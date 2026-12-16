import http from 'node:http';
import { loadEnv } from './config/env.js';
import { connectMongo, disconnectMongo } from './db/mongo.js';
import { createLogger } from './lib/logger.js';
import { createEmailSender } from './services/email/index.js';
import { createMediaStore } from './services/media/index.js';
import { createApp } from './app.js';

/**
 * Process entry point: validate config, connect to the database, start listening,
 * and shut down cleanly when the platform asks us to stop.
 */
async function main() {
  const env = loadEnv();
  const logger = createLogger({ level: env.LOG_LEVEL, pretty: env.NODE_ENV === 'development' });
  await connectMongo(env.MONGO_URL);

  const app = createApp({
    env,
    logger,
    email: createEmailSender(env, logger),
    media: createMediaStore(env),
  });
  // We create the HTTP server ourselves (instead of app.listen) because Socket.IO (M5)
  // must attach to this same server object to share the port with the REST API.
  const server = http.createServer(app);

  server.listen(env.PORT, () => {
    logger.info(`Huddle API listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  // Hosting platforms send SIGTERM before stopping or redeploying a container; Ctrl+C sends
  // SIGINT. We stop accepting new connections, let in-flight requests finish, close the DB
  // pool, then exit. Without this, requests in progress during a deploy would be cut off.
  const shutdown = (signal: string) => {
    logger.info(`${signal} received, shutting down`);
    server.close(async () => {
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
