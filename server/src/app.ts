import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import type { Env } from './config/env.js';
import { healthRouter } from './routes/health.js';
import { errorHandler, notFound } from './middleware/errors.js';

/**
 * Build the Express application WITHOUT starting it.
 *
 * Keeping "build the app" (here) separate from "listen on a port" (server.ts) means tests can
 * hand the app straight to Supertest, which sends fake HTTP requests in memory: no real port,
 * no port clashes between parallel test files.
 *
 * Middleware runs top to bottom, in the order of the app.use() calls, for every request.
 */
export function createApp(env: Pick<Env, 'CLIENT_ORIGIN'>) {
  const app = express();

  // Behind Render's / the load balancer's proxy, the real client IP is in X-Forwarded-For.
  // Trusting exactly one proxy hop makes req.ip correct (rate limiting in M1 depends on it)
  // without letting clients spoof their IP by sending their own X-Forwarded-For header.
  app.set('trust proxy', 1);

  // helmet sets safe HTTP response headers (e.g. X-Content-Type-Options: nosniff).
  app.use(helmet());

  // CORS: browsers block a page on one origin (the Vercel frontend) from reading responses
  // from another origin (this API) unless the API says that origin is allowed.
  // credentials: true allows the refresh-token cookie to be sent (see ADR 0011).
  app.use(cors({ origin: env.CLIENT_ORIGIN, credentials: true }));

  // Parse JSON request bodies into req.body. The size cap stops someone from sending
  // a huge body to tie up memory and CPU.
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRouter);

  // These two must come last: they only run if no route above handled the request.
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
