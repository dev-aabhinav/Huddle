import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import type { Env } from './config/env.js';
import type { Logger } from './lib/logger.js';
import { createHealthRouter } from './routes/health.js';
import { createAuthRouter } from './routes/auth.js';
import { createUserRouter } from './routes/users.js';
import { createFriendRouter } from './routes/friends.js';
import { createPostRouter } from './routes/posts.js';
import { createStoryRouter } from './routes/stories.js';
import { createCallRouter } from './routes/calls.js';
import { createIceServerProvider } from './services/iceServers.js';
import { createChatRouter } from './routes/chats.js';
import { createNotificationRouter } from './routes/notifications.js';
import { requireAuth } from './middleware/requireAuth.js';
import { errorHandler, notFound } from './middleware/errors.js';
import {
  createAuthRateLimiters,
  createUserRateLimiters,
  DEFAULT_RATE_LIMITS,
  type RateLimitConfig,
} from './middleware/rateLimits.js';
import { createAuthService } from './services/auth.js';
import { createUserService } from './services/users.js';
import { createFriendService } from './services/friends.js';
import { createPostService } from './services/posts.js';
import { createStoryService } from './services/stories.js';
import { createCallService } from './services/calls.js';
import { createChatService } from './services/chats.js';
import { createNotificationService } from './services/notifications.js';
import { createHub, type Hub } from './realtime/hub.js';
import type { EmailSender } from './services/email/index.js';
import type { MediaStore } from './services/media/index.js';
import { createImageUrls } from './services/media/urls.js';
import type { RedisConnections } from './db/redis.js';

/** Everything the app needs from outside. Tests pass fakes (console email, silent logger, high limits). */
export interface AppDeps {
  env: Env;
  logger: Logger;
  email: EmailSender;
  /** null when Cloudinary is not configured: uploads then answer 503. */
  media: MediaStore | null;
  rateLimits?: Partial<RateLimitConfig>;
  /** Shared with the Socket.IO server (server.ts). Defaults to a hub with no sockets attached. */
  hub?: Hub;
  /** How long a call rings before it is missed (tests use a short one). */
  callRingMs?: number;
  /** Shared rate-limit counters across instances; null/absent = in memory (ADR 0031). */
  redis?: RedisConnections | null;
}

/**
 * Build the Express application WITHOUT starting it.
 *
 * Keeping "build the app" (here) separate from "listen on a port" (server.ts) means tests can
 * hand the app straight to Supertest, which sends fake HTTP requests in memory: no real port,
 * no port clashes between parallel test files.
 *
 * Middleware runs top to bottom, in the order of the app.use() calls, for every request.
 */
export function createApp(deps: AppDeps) {
  return buildApp(deps).app;
}

/**
 * Like createApp, but also returns the services, so server.ts can give the Socket.IO server the
 * same chat service and hub the REST routes use (one source of truth, one set of rooms).
 */
export function buildApp(deps: AppDeps) {
  const { env, logger, email, media } = deps;
  const hub = deps.hub ?? createHub();
  const app = express();

  // Behind proxies (Nginx locally; Vercel and Render's load balancer in production) the real
  // client IP is in X-Forwarded-For. Each proxy appends the address it received the request
  // from, so the client is N entries from the right. Trusting exactly that many hops makes req.ip
  // correct (the rate limiters depend on it) without letting a client fake its IP by sending its
  // own X-Forwarded-For: anything further left is ignored. Default 1; see docs/DEPLOYMENT.md.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  // One structured log line per request (method, url, status, duration) with a request id.
  // Health checks are polled constantly by the platform, so they are not logged.
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url?.startsWith('/api/health') ?? false },
    }),
  );

  // helmet sets safe HTTP response headers (e.g. X-Content-Type-Options: nosniff).
  app.use(helmet());

  // CORS: browsers block a page on one origin (the Vercel frontend) from reading responses
  // from another origin (this API) unless the API says that origin is allowed.
  // credentials: true allows the refresh-token cookie to be sent (see ADR 0011).
  app.use(cors({ origin: env.CLIENT_ORIGIN, credentials: true }));

  // Parse JSON request bodies into req.body. The size cap stops someone from sending
  // a huge body to tie up memory and CPU.
  app.use(express.json({ limit: '100kb' }));

  // Parse the Cookie header into req.cookies (needed for the refresh-token cookie).
  app.use(cookieParser());

  // Services are created once and shared by all requests.
  const images = createImageUrls(env.CLOUDINARY_CLOUD_NAME);
  const notifications = createNotificationService({ images, hub, logger });
  const auth = createAuthService({ env, email, images, media, logger, hub });
  const users = createUserService({ images, media, logger });
  const friends = createFriendService({ images, users, hub, notifications });
  const posts = createPostService({ images, media, logger, users, notifications });
  const stories = createStoryService({ images, media, logger });
  const chats = createChatService({ images, media, logger, hub, users });
  const calls = createCallService({
    images,
    hub,
    logger,
    notifications,
    ringMs: deps.callRingMs,
  });

  const limitConfig = { ...DEFAULT_RATE_LIMITS, ...deps.rateLimits };
  const authLimits = createAuthRateLimiters(limitConfig, deps.redis);
  const userLimits = createUserRateLimiters(limitConfig, deps.redis);
  // Every route below requires a valid access token, then counts against the user's budget.
  const loggedIn = [requireAuth(env.JWT_ACCESS_SECRET), userLimits.api];

  app.use('/api/health', createHealthRouter({ redis: deps.redis }));
  app.use('/api/auth', createAuthRouter({ env, auth, limits: authLimits }));
  app.use(
    '/api/users',
    ...loggedIn,
    createUserRouter({ users, friends, posts, limits: userLimits }),
  );
  app.use('/api/friends', ...loggedIn, createFriendRouter({ friends }));
  app.use('/api/posts', ...loggedIn, createPostRouter({ posts, limits: userLimits }));
  app.use('/api/stories', ...loggedIn, createStoryRouter({ stories, limits: userLimits }));
  app.use('/api/chats', ...loggedIn, createChatRouter({ chats, limits: userLimits }));
  app.use('/api/notifications', ...loggedIn, createNotificationRouter({ notifications }));
  app.use(
    '/api/calls',
    ...loggedIn,
    createCallRouter({ calls, iceServers: createIceServerProvider(env, logger) }),
  );

  // These two must come last: they only run if no route above handled the request.
  app.use(notFound);
  app.use(errorHandler);

  return { app, hub, chats, calls, notifications };
}
