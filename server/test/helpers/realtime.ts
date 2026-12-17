import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connectClient, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../src/realtime/events.js';
import { createMemoryPresence, createRedisPresence } from '../../src/realtime/presence.js';
import { connectRedis } from '../../src/db/redis.js';
import type { RateLimitConfig } from '../../src/middleware/rateLimits.js';
import {
  attachSocketServer,
  socketHandlersIdle,
  type SocketLimits,
} from '../../src/realtime/socket.js';
import { createTestApp, testEnv, type TestApp } from './app.js';
import { createLogger } from '../../src/lib/logger.js';

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** Redis for tests: the docker compose container locally, a service container in CI. */
export const REDIS_URL_TEST = process.env.REDIS_URL_TEST ?? 'redis://localhost:6379';

/**
 * A REAL server on a random free port: Express app + Socket.IO sharing one HTTP server, exactly
 * like server.ts. Socket tests need a real port because socket.io-client opens a real
 * WebSocket (Supertest's in-memory trick only works for plain HTTP requests).
 */
export async function startRealtimeServer(
  options: {
    limits?: Partial<SocketLimits>;
    callRingMs?: number;
    rateLimits?: Partial<RateLimitConfig>;
    /**
     * Run this instance against Redis (adapter, presence, shared limits), like one of several
     * API processes. Instances started with the same namespace share rooms and counters; use a
     * namespace unique to the test file so parallel files don't hear each other.
     */
    redisNamespace?: string;
  } = {},
) {
  const redis = options.redisNamespace
    ? await connectRedis(REDIS_URL_TEST, createLogger({ level: 'silent' }), options.redisNamespace)
    : null;
  const presence = redis ? createRedisPresence(redis) : createMemoryPresence();
  const t = createTestApp({
    callRingMs: options.callRingMs,
    rateLimits: options.rateLimits,
    redis,
  });
  const server = http.createServer(t.app);
  const io = attachSocketServer(server, {
    env: testEnv,
    logger: createLogger({ level: 'silent' }),
    hub: t.hub,
    chats: t.chats,
    calls: t.calls,
    presence,
    limits: options.limits,
    redis,
  });
  // Port 0 = "any free port"; the OS picks one, so parallel test files never clash.
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  const clients: ClientSocket[] = [];

  return {
    ...t,
    url,
    io,
    presence,
    redis,
    /** Connect as a user and wait until the server has accepted the connection. */
    async connect(accessToken: string | undefined): Promise<ClientSocket> {
      const socket: ClientSocket = connectClient(url, {
        auth: accessToken === undefined ? {} : { token: accessToken },
        // Skip the long-polling start; tests want one plain WebSocket.
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      clients.push(socket);
      // Wait for session:ready (not just 'connect'): only then is the socket in its rooms, so a
      // test can't race the server's setup.
      await new Promise<void>((resolve, reject) => {
        socket.once('session:ready', () => resolve());
        socket.once('connect_error', reject);
      });
      return socket;
    },
    /** Like connect, but expects the server to refuse; returns the error message. */
    async connectError(accessToken: string | undefined): Promise<string> {
      const socket: ClientSocket = connectClient(url, {
        auth: accessToken === undefined ? {} : { token: accessToken },
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      clients.push(socket);
      return new Promise((resolve, reject) => {
        socket.once('connect', () => reject(new Error('connected unexpectedly')));
        socket.once('connect_error', (err) => resolve(err.message));
      });
    },
    async close() {
      clients.forEach((c) => c.disconnect());
      t.calls.close();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await socketHandlersIdle(io);
      await presence.close();
      await redis?.close();
    },
  };
}

export type RealtimeServer = Awaited<ReturnType<typeof startRealtimeServer>> & TestApp;

/** Resolve with the next `event` (matching `match`, if given); fail after `ms`. */
export function nextEvent<E extends keyof ServerToClientEvents>(
  socket: ClientSocket,
  event: E,
  match: (...args: Parameters<ServerToClientEvents[E]>) => boolean = () => true,
  ms = 2000,
): Promise<Parameters<ServerToClientEvents[E]>[0]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener as never);
      reject(new Error(`timed out waiting for ${event}`));
    }, ms);
    const listener = (...args: Parameters<ServerToClientEvents[E]>) => {
      if (!match(...args)) return;
      clearTimeout(timer);
      socket.off(event, listener as never);
      resolve(args[0]);
    };
    socket.on(event, listener as never);
  });
}

/** Collect every `event` received during `ms` (to prove something did NOT happen, or once only). */
export async function collect<E extends keyof ServerToClientEvents>(
  socket: ClientSocket,
  event: E,
  ms = 300,
): Promise<Parameters<ServerToClientEvents[E]>[0][]> {
  const seen: Parameters<ServerToClientEvents[E]>[0][] = [];
  const listener = (arg: Parameters<ServerToClientEvents[E]>[0]) => seen.push(arg);
  socket.on(event, listener as never);
  await new Promise((r) => setTimeout(r, ms));
  socket.off(event, listener as never);
  return seen;
}
