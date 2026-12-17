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
import { createAdapter } from '@socket.io/redis-adapter';
import type { RedisConnections } from '../db/redis.js';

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

/** A fixed-window counter: at most `max` per key per window. */
interface WindowLimiter {
  allow(key: string): Promise<boolean>;
  /** Forget a key (a socket that disconnected), so memory doesn't grow forever. */
  forget(key: string): void;
}

/** In memory: right for keys that live on one instance (a socket), or with a single instance. */
function createWindowLimiter(max: number, windowMs: number): WindowLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    async allow(key: string): Promise<boolean> {
      const now = Date.now();
      const w = windows.get(key);
      if (!w || now - w.start >= windowMs) {
        windows.set(key, { start: now, count: 1 });
        return true;
      }
      w.count += 1;
      return w.count <= max;
    },
    forget(key: string) {
      windows.delete(key);
    },
  };
}

/**
 * In Redis, shared by all instances (ADR 0031): a user's tabs may be connected to different
 * instances, and the limit is per user. One MULTI: create the counter with an expiry if it
 * doesn't exist (SET ... PX NX), then INCR it. The key disappears when the window ends.
 * If Redis fails, the message is allowed (fail open) and the error logged.
 */
/**
 * A warning for a failure that repeats on every message (Redis down at 1,000 messages a second
 * would otherwise write 1,000 log lines a second). Logs at most once per interval, with how many
 * were skipped since the last line.
 */
function throttledWarn(logger: Logger, msg: string, intervalMs = 10_000) {
  let last = 0;
  let skipped = 0;
  return (err: unknown) => {
    const now = Date.now();
    if (now - last < intervalMs) {
      skipped++;
      return;
    }
    logger.warn({ err, skipped }, msg);
    last = now;
    skipped = 0;
  };
}

/**
 * The Redis adapter publishes every broadcast WITHOUT waiting for the result (fire and forget).
 * While Redis is unreachable each of those publishes fails, nothing handles the failure, and
 * Node.js stops the whole process on an unhandled promise rejection. Found in M7 by killing
 * Redis during a load test: both API instances crashed and dropped every connection.
 *
 * This hands the adapter the same client with one change: a failed publish is logged and
 * swallowed. The local part of every broadcast still runs, so users on THIS instance keep
 * chatting; only delivery to other instances stops until Redis is back (ADR 0031).
 */
export function withSafePublish(client: RedisConnections['client'], logger: Logger) {
  const warn = throttledWarn(logger, 'Redis publish failed; other instances miss this event');
  return new Proxy(client, {
    get(target, prop) {
      if (prop === 'publish') {
        return (...args: Parameters<typeof target.publish>) =>
          target.publish(...args).catch((err: unknown) => {
            warn(err);
            return 0; // "delivered to 0 subscribers", what Redis would say with no listeners
          });
      }
      const value: unknown = Reflect.get(target, prop, target);
      // Bind methods to the real client: ioredis keeps its state on `this`.
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function createRedisWindowLimiter(
  redis: RedisConnections,
  name: string,
  max: number,
  windowMs: number,
  logger: Logger,
): WindowLimiter {
  const warn = throttledWarn(logger, 'Socket rate limit check failed; allowing');
  return {
    async allow(key: string): Promise<boolean> {
      const redisKey = `${redis.namespace}:sl:${name}:${key}`;
      try {
        const results = await redis.client
          .multi()
          .set(redisKey, '0', 'PX', windowMs, 'NX')
          .incr(redisKey)
          .exec();
        const count = Number(results?.[1]?.[1] ?? 0);
        return count <= max;
      } catch (err) {
        warn(err);
        return true;
      }
    },
    forget() {},
  };
}

/**
 * Disconnect handlers still running, per server. Shutdown waits for them before closing Redis
 * and MongoDB, otherwise their last writes (presence, "offline" broadcasts) hit closed connections.
 */
const pendingDisconnects = new WeakMap<IoServer, Set<Promise<void>>>();

/** Resolves when every disconnect handler that has started has finished. */
export async function socketHandlersIdle(io: IoServer): Promise<void> {
  await Promise.allSettled([...(pendingDisconnects.get(io) ?? [])]);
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
    /** Set when REDIS_URL is: rooms, emits and fetchSockets then span every instance. */
    redis?: RedisConnections | null;
  },
): IoServer {
  const { env, logger, hub, chats, calls, presence, redis } = deps;
  const limits = { ...DEFAULT_SOCKET_LIMITS, ...deps.limits };
  // Messages are limited per USER, whose tabs may be on different instances: shared in Redis.
  const messageLimiter = redis
    ? createRedisWindowLimiter(redis, 'messages', limits.messages, limits.windowMs, logger)
    : createWindowLimiter(limits.messages, limits.windowMs);
  // Signals are limited per SOCKET, and a socket lives on exactly one instance: memory is right.
  const signalLimiter = createWindowLimiter(limits.signals, limits.windowMs);

  const io: IoServer = new Server(httpServer, {
    // Browsers on other origins may not open a socket here (same rule as the REST CORS setting).
    cors: { origin: env.CLIENT_ORIGIN, credentials: true },
    // The client bundles its own copy; don't serve /socket.io/socket.io.js.
    serveClient: false,
    // Largest single message from a client. Text is ≤ 2,000 chars; images go over REST.
    maxHttpBufferSize: 64 * 1024,
  });

  // The Redis adapter (ADR 0007): io.to(room).emit(...) is published to Redis, every instance
  // receives it and delivers it to the sockets in that room that IT holds. Same for
  // fetchSockets, socketsJoin and disconnectSockets. Hostel analogy: the intercoms of all
  // blocks are wired together, so an announcement for "room 12" is heard wherever room 12 is.
  const pending = new Set<Promise<void>>();
  pendingDisconnects.set(io, pending);

  if (redis) {
    io.adapter(
      createAdapter(withSafePublish(redis.client, logger), redis.subscriber, {
        key: `${redis.namespace}:socket.io`,
      }),
    );

    // After a Redis outage, put things right once it is back (ADR 0031). The sockets stayed
    // connected to THIS instance the whole time, so their clients never reconnected and never
    // asked "what did I miss?". Meanwhile, messages from other instances weren't delivered, and
    // a Redis that restarted empty has forgotten who is online.
    let redisWasLost = false;
    redis.client.on('close', () => {
      redisWasLost = true;
    });
    redis.client.on('ready', () => {
      if (!redisWasLost) return;
      redisWasLost = false;
      void recoverAfterRedisOutage().catch((err: unknown) =>
        logger.warn({ err }, 'Recovery after the Redis outage failed'),
      );
    });
  }

  async function recoverAfterRedisOutage() {
    const sockets = await io.local.fetchSockets();
    const backOnline = await presence.restore(
      sockets.map((s) => ({ userId: s.data.userId, socketId: s.id })),
    );
    for (const userId of backOnline) await broadcastPresence(userId, true, null);
    // The same signal as after a reconnect: clients run their catch-up (ADR 0021).
    io.local.emit('session:ready');
    logger.info({ sockets: sockets.length }, 'Recovered after a Redis outage');
  }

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
      // Only now can the client safely ask "what did I miss?" (see session:ready in events.ts).
      socket.emit('session:ready');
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
      if (!(await messageLimiter.allow(userId))) {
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
      if (!(await signalLimiter.allow(socket.id))) {
        throw new AppError(429, 'RATE_LIMITED', 'Too many call signals');
      }
      await calls.signal(socket.id, callId, data);
    });

    socket.on('disconnect', () => {
      clearTimeout(expiryTimer);
      signalLimiter.forget(socket.id);
      const work = (async () => {
        // A call this tab was in can't continue without it (ADR 0030).
        const callsEnded = calls
          .socketGone(socket.id)
          .catch((err: unknown) =>
            logger.warn({ err, userId }, 'Ending calls on disconnect failed'),
          );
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
        await callsEnded;
      })();
      pending.add(work);
      void work.finally(() => pending.delete(work));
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
