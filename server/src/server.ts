import http from 'node:http';
import { loadEnv } from './config/env.js';
import { connectMongo, disconnectMongo } from './db/mongo.js';
import { createLogger } from './lib/logger.js';
import { createEmailSender } from './services/email/index.js';
import { createMediaStore } from './services/media/index.js';
import { startStorySweeper } from './services/stories.js';
import { buildApp } from './app.js';
import { attachSocketServer, socketHandlersIdle } from './realtime/socket.js';
import { createMemoryPresence, createRedisPresence } from './realtime/presence.js';
import { connectRedis } from './db/redis.js';

/**
 * Process entry point: validate config, connect to the database, start listening,
 * and shut down cleanly when the platform asks us to stop.
 */
async function main() {
  const env = loadEnv();
  // Human-friendly logs only for a developer at a terminal; containers (no TTY) log JSON lines,
  // which log collectors can parse (and pino-pretty, a dev dependency, isn't installed there).
  const logger = createLogger({
    level: env.LOG_LEVEL,
    pretty: env.NODE_ENV === 'development' && process.stdout.isTTY,
  });
  await connectMongo(env.MONGO_URL);
  // With REDIS_URL, this process can run next to other instances (ADR 0007, ADR 0031).
  const redis = env.REDIS_URL ? await connectRedis(env.REDIS_URL, logger) : null;
  const presence = redis ? createRedisPresence(redis) : createMemoryPresence();

  const media = createMediaStore(env);
  const { app, hub, chats, calls } = buildApp({
    env,
    logger,
    email: createEmailSender(env, logger),
    media,
    redis,
  });
  // Every 10 minutes, delete expired stories together with their images (ADR 0027).
  const stopSweeper = startStorySweeper(media, logger);
  // We create the HTTP server ourselves (instead of app.listen) because Socket.IO must attach to
  // this same server object to share the port with the REST API.
  const server = http.createServer(app);
  const io = attachSocketServer(server, {
    env,
    logger,
    hub,
    chats,
    calls,
    presence,
    redis,
  });

  server.listen(env.PORT, () => {
    logger.info(
      `Huddle API listening on port ${env.PORT} (${env.NODE_ENV}, ${redis ? 'Redis: multi-instance' : 'no Redis: single instance'})`,
    );
  });

  // Hosting platforms send SIGTERM before stopping or redeploying a container; Ctrl+C sends
  // SIGINT. We stop accepting new connections, let in-flight requests finish, close the DB
  // pool, then exit. Without this, requests in progress during a deploy would be cut off.
  const shutdown = (signal: string) => {
    logger.info(`${signal} received, shutting down`);
    stopSweeper();
    calls.close();
    // io.close() disconnects every socket, then closes the HTTP server, which waits for
    // in-flight requests. (http's server.close() alone would wait forever: a WebSocket stays
    // open until someone closes it.) Clients reconnect on their own once we are back.
    void io.close(async () => {
      // Let disconnect handlers finish their writes (presence, "offline") before closing.
      await socketHandlersIdle(io);
      await presence.close();
      await redis?.close();
      await disconnectMongo();
      process.exit(0);
    });
    // Safety net: if something keeps the server open (e.g. a hung connection), exit anyway.
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
