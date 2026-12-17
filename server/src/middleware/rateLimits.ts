import type { Request } from 'express';
import { rateLimit, type RateLimitRequestHandler } from 'express-rate-limit';
import type { RedisConnections } from '../db/redis.js';
import { RedisStore, type RedisReply } from 'rate-limit-redis';

/**
 * Limits per client IP (or per user) within a time window. Counters live in this process's
 * memory, or in Redis when it is configured, so several API instances share one count
 * (ADR 0031). Without that, two instances behind a load balancer would each allow the full
 * budget: 10 login attempts would become 20.
 */
export interface RateLimitConfig {
  windowMs: number;
  /** login attempts: slows password guessing */
  login: number;
  /** endpoints that send emails (signup, resend, forgot): stops email flooding */
  emailSend: number;
  /** endpoints that check a 6-digit code: slows code guessing (on top of 5 tries per code) */
  codeCheck: number;
  /** everything else under /api/auth */
  general: number;
  /** all other API calls, per logged-in user (not per IP) */
  api: number;
  /** image uploads, per logged-in user: each one costs Cloudinary storage and bandwidth */
  uploads: number;
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  windowMs: 15 * 60 * 1000,
  login: 10,
  emailSend: 5,
  codeCheck: 10,
  general: 100,
  api: 600,
  uploads: 20,
};

/**
 * Where counters are kept. `name` keeps each limiter's counters apart in Redis (otherwise the
 * login and general limiters would add to the same key for one IP).
 */
type StoreFor = (name: string) => RedisStore | undefined;

/** Memory (default) or Redis, decided once from whether a Redis client was given. */
function storesFrom(redis: RedisConnections | null | undefined): StoreFor {
  if (!redis) return () => undefined;
  return (name) =>
    new RedisStore({
      // rate-limit-redis works with any Redis client through one "send this command" function.
      sendCommand: (command: string, ...args: string[]) =>
        redis.client.call(command, ...args) as Promise<RedisReply>,
      prefix: `${redis.namespace}:rl:${name}:`,
    });
}

function limiter(
  windowMs: number,
  limit: number,
  store: RedisStore | undefined,
  keyGenerator?: (req: Request) => string,
): RateLimitRequestHandler {
  return rateLimit({
    windowMs,
    limit,
    ...(store
      ? {
          store,
          // If Redis is unreachable, let the request through (and log it) instead of failing
          // every request with a 500: "fail open". Passwords are still argon2-hashed and codes
          // still have 5 attempts each, so a short Redis outage doesn't open the door wide.
          passOnStoreError: true,
        }
      : {}),
    // Default key: the client IP. Per-user limiters pass their own key function.
    ...(keyGenerator ? { keyGenerator } : {}),
    // Send the standard RateLimit / RateLimit-Policy headers so clients know when to retry.
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Too many attempts, please try again later' },
      });
    },
  });
}

export function createAuthRateLimiters(config: RateLimitConfig, redis?: RedisConnections | null) {
  const store = storesFrom(redis);
  return {
    login: limiter(config.windowMs, config.login, store('login')),
    emailSend: limiter(config.windowMs, config.emailSend, store('email')),
    codeCheck: limiter(config.windowMs, config.codeCheck, store('code')),
    general: limiter(config.windowMs, config.general, store('auth')),
  };
}

/**
 * Limits for logged-in API routes, keyed by user id. These run AFTER requireAuth, so req.userId
 * is set. Per user is fairer than per IP here: students on one campus network share an IP.
 */
export function createUserRateLimiters(config: RateLimitConfig, redis?: RedisConnections | null) {
  const store = storesFrom(redis);
  const byUser = (req: Request) => `user:${req.userId}`;
  return {
    api: limiter(config.windowMs, config.api, store('api'), byUser),
    uploads: limiter(config.windowMs, config.uploads, store('uploads'), byUser),
  };
}
