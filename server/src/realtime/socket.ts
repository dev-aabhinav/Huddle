import type http from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import { User } from '../models/User.js';
import {
  presenceQuerySchema,
  receiptSchema,
  sendMessageSchema,
  typingSchema,
} from '../schemas/chats.js';
import {
  authRefreshSchema,
  callIdSchema,
  callInviteSchema,
  callSignalSchema,
} from '../schemas/calls.js';
import type { CallService } from '../services/calls.js';
import type { ChatService } from '../services/chats.js';
import { verifyAccessTokenClaims } from '../services/tokens.js';
import {
  chatRoom,
  userRoom,
  type Ack,
  type ClientToServerEvents,
  type PresenceInfo,
  type ServerToClientEvents,
  type SocketData,
} from './events.js';
import type { Hub, IoServer } from './hub.js';
import type { PresenceStore } from './presence.js';

type HuddleSocket = Socket<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

export interface SocketLimits {
  /** Messages one user may send per window (all their sockets together, on this instance). */
  messages: number;
  windowMs: number;
  /**
   * WebRTC signals (offer, answer, ICE candidates) one socket may relay per window. A call
   * needs a few dozen; the cap stops the relay being used to flood the other person.
   */
  signals: number;
}

export const DEFAULT_SOCKET_LIMITS: SocketLimits = { messages: 30, windowMs: 10_000, signals: 200 };

/**
 * Fixed-window counter per user, in memory. Like the REST limits (ADR 0010 notes), it resets
 * when the process restarts and is per instance; Redis can back it in M7 if needed.
 */
function createWindowLimiter(max: number, windowMs: number) {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    allow(key: string): boolean {
      const now = Date.now();
      const w = windows.get(key);
      if (!w || now - w.start >= windowMs) {
        windows.set(key, { start: now, count: 1 });
        return true;
      }
      w.count += 1;
      return w.count <= max;
    },
    /** Forget a key (a socket that disconnected), so the map doesn't grow forever. */
    forget(key: string) {
      windows.delete(key);
    },
  };
}

/** Turn any thrown error into an ack the client can show; unexpected ones are logged as bugs. */
function toAckError(err: unknown, logger: Logger): Ack {
  if (err instanceof AppError)
    return { ok: false, error: { code: err.code, message: err.message } };
  if (err instanceof z.ZodError) {
    return {
      ok: false,
      error: { code: 'VALIDATION_FAILED', message: err.issues[0]?.message ?? 'Invalid data' },
    };
  }
  logger.error({ err }, 'Socket handler failed');
  return { ok: false, error: { code: 'INTERNAL', message: 'Something went wrong' } };
}

/**
 * Attach Socket.IO to the HTTP server the REST API already listens on (same port, ADR 0006).
 *
 * Hostel analogy: REST is the office window (you ask, it answers). Socket.IO is the intercom in
 * each room: the office can call you the moment something happens.
 */
export function attachSocketServer(
  httpServer: http.Server,
  deps: {
    env: Env;
    logger: Logger;
    hub: Hub;
    chats: ChatService;
    calls: CallService;
    presence: PresenceStore;
    limits?: Partial<SocketLimits>;
  },
): IoServer {
  const { env, logger, hub, chats, calls, presence } = deps;
  const limits = { ...DEFAULT_SOCKET_LIMITS, ...deps.limits };
  const messageLimiter = createWindowLimiter(limits.messages, limits.windowMs);
  const signalLimiter = createWindowLimiter(limits.signals, limits.windowMs);

  const io: IoServer = new Server(httpServer, {
    // Browsers on other origins may not open a socket here (same rule as the REST CORS setting).
    cors: { origin: env.CLIENT_ORIGIN, credentials: true },
    // The client bundles its own copy; don't serve /socket.io/socket.io.js.
    serveClient: false,
    // Largest single message from a client. Text is ≤ 2,000 chars; images go over REST.
    maxHttpBufferSize: 64 * 1024,
  });

  /**
   * Handshake authentication: runs ONCE per connection, before "connection". The client sends
   * its access token in `auth.token` (not in a cookie or query string: query strings end up in
   * logs). A bad or missing token refuses the connection; the client refreshes and reconnects.
   */
  io.use((socket, next) => {
    const token: unknown = socket.handshake.auth?.token;
    if (typeof token !== 'string') return next(new Error('AUTH_REQUIRED'));
    try {
      const { userId, expiresAt } = verifyAccessTokenClaims(token, env.JWT_ACCESS_SECRET);
      socket.data.userId = userId;
      socket.data.expiresAt = expiresAt.getTime();
      next();
    } catch {
      next(new Error('TOKEN_INVALID'));
    }
  });

  io.on('connection', (socket: HuddleSocket) => {
    const userId = socket.data.userId;

    // A socket can stay open for hours, but the token proving who it is lasts 15 minutes. Close
    // it when the token expires, unless the client sends a fresh one first (`auth:refresh`
    // below). A user whose sessions were revoked can't get a fresh token, so they are cut off.
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    function scheduleExpiry() {
      clearTimeout(expiryTimer);
      expiryTimer = setTimeout(
        () => socket.disconnect(true),
        Math.max(0, socket.data.expiresAt - Date.now()),
      );
      expiryTimer.unref();
    }
    scheduleExpiry();

    // Joining rooms needs a database read. Handlers are registered synchronously below (so no
    // event that arrives meanwhile is dropped) and each waits for this promise first.
    const ready = (async () => {
      // Count this connection FIRST, before any await. Otherwise, opening a new tab while closing
      // the old one could let the old tab's disconnect run during our database read, see zero
      // connections and tell friends "offline" although a tab is still open.
      const cameOnline = await presence.connect(userId, socket.id);
      await socket.join(userRoom(userId));
      const chatIds = await chats.chatIdsOf(userId);
      if (chatIds.length > 0) await socket.join(chatIds.map(chatRoom));
      if (cameOnline) await broadcastPresence(userId, true, null);
    })().catch((err: unknown) => {
      logger.error({ err, userId }, 'Socket setup failed');
      socket.disconnect(true);
    });

    /** Wrap a handler: wait for setup, validate the payload, reply through the ack if given. */
    function on<T, R extends object>(
      event: keyof ClientToServerEvents,
      schema: z.ZodType<T>,
      handler: (data: T) => Promise<R | void>,
    ) {
      socket.on(event, async (payload: unknown, ack?: unknown) => {
        const reply = typeof ack === 'function' ? (ack as (res: Ack<R>) => void) : null;
        try {
          await ready;
          const result = await handler(schema.parse(payload));
          reply?.({ ok: true, ...(result ?? ({} as R)) });
        } catch (err) {
          reply?.(toAckError(err, logger) as Ack<R>);
        }
      });
    }

    // Swap in a fresh access token without reconnecting (no gap in chat, no dropped call).
    on('auth:refresh', authRefreshSchema, async ({ token }) => {
      let claims;
      try {
        claims = verifyAccessTokenClaims(token, env.JWT_ACCESS_SECRET);
      } catch {
        throw new AppError(401, 'TOKEN_INVALID', 'Token is invalid or expired');
      }
      // A token for someone else must never take over this connection.
      if (claims.userId !== userId)
        throw new AppError(403, 'WRONG_USER', 'Token is for another user');
      socket.data.expiresAt = claims.expiresAt.getTime();
      scheduleExpiry();
      return { expiresAt: claims.expiresAt.toISOString() };
    });

    on('message:send', sendMessageSchema, async ({ chatId, clientMessageId, text }) => {
      if (!messageLimiter.allow(userId)) {
        throw new AppError(429, 'RATE_LIMITED', 'You are sending messages too fast');
      }
      const { message } = await chats.send(userId, chatId, { clientMessageId, text });
      // The ack IS the delivery confirmation for the sender (ADR 0021).
      return { message };
    });

    on('message:delivered', receiptSchema, async ({ chatId, seq }) => {
      await chats.markReceipt(userId, chatId, seq, 'delivered');
    });

    on('message:read', receiptSchema, async ({ chatId, seq }) => {
      await chats.markReceipt(userId, chatId, seq, 'read');
    });

    // Typing is high-frequency and unimportant: no database, no ack. Membership is checked
    // through the socket's rooms (it is in `chat:<id>` only if it is a member).
    on('typing', typingSchema, async ({ chatId, typing }) => {
      if (!socket.rooms.has(chatRoom(chatId))) return;
      socket.to(chatRoom(chatId)).emit('typing', { chatId, userId, typing });
    });

    // Presence of specific people, for the chat screen. Only friends' presence is shared.
    on('presence:get', presenceQuerySchema, async ({ userIds }) => {
      const me = await User.findById(userId).select('friends').lean();
      const friends = new Set(me?.friends.map((f) => f.toString()));
      const visible = userIds.filter((id) => friends.has(id));
      const people = await User.find({ _id: { $in: visible } })
        .select('lastSeenAt')
        .lean();
      const items: PresenceInfo[] = await Promise.all(
        people.map(async (p) => ({
          userId: p._id.toString(),
          online: await presence.isOnline(p._id.toString()),
          lastSeenAt: p.lastSeenAt?.toISOString() ?? null,
        })),
      );
      return { items };
    });

    // ---- calls (ADR 0008, ADR 0030): this server only relays setup messages ----------------

    on('call:invite', callInviteSchema, async (input) => ({
      call: await calls.invite(userId, socket.id, input),
    }));
    on('call:accept', callIdSchema, async ({ callId }) => calls.accept(userId, socket.id, callId));
    on('call:decline', callIdSchema, async ({ callId }) => calls.decline(userId, callId));
    on('call:hangup', callIdSchema, async ({ callId }) => calls.hangup(userId, callId));
    on('call:signal', callSignalSchema, async ({ callId, data }) => {
      if (!signalLimiter.allow(socket.id)) {
        throw new AppError(429, 'RATE_LIMITED', 'Too many call signals');
      }
      await calls.signal(socket.id, callId, data);
    });

    socket.on('disconnect', async () => {
      clearTimeout(expiryTimer);
      signalLimiter.forget(socket.id);
      // A call this tab was in can't continue without it (ADR 0030).
      calls
        .socketGone(socket.id)
        .catch((err: unknown) => logger.warn({ err, userId }, 'Ending calls on disconnect failed'));
      try {
        await ready;
        if (await presence.disconnect(userId, socket.id)) {
          const lastSeenAt = new Date();
          await User.updateOne({ _id: userId }, { $set: { lastSeenAt } });
          await broadcastPresence(userId, false, lastSeenAt.toISOString());
        }
      } catch (err) {
        logger.warn({ err, userId }, 'Presence update on disconnect failed');
      }
    });
  });

  /** Tell a user's friends that they came online or went offline. */
  async function broadcastPresence(userId: string, online: boolean, lastSeenAt: string | null) {
    const me = await User.findById(userId).select('friends').lean();
    if (!me) return;
    hub.toUsers(
      me.friends.map((f) => f.toString()),
      'presence',
      { userId, online, lastSeenAt },
    );
  }

  hub.attach(io);
  return io;
}
