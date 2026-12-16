import type { Request } from 'express';
import { rateLimit, type RateLimitRequestHandler } from 'express-rate-limit';

/**
 * Limits per client IP within a sliding time window. Counters live in this process's memory;
 * with several API instances (M7) they move to Redis so all instances share one count.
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

function limiter(
  windowMs: number,
  limit: number,
  keyGenerator?: (req: Request) => string,
): RateLimitRequestHandler {
  return rateLimit({
    windowMs,
    limit,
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

export function createAuthRateLimiters(config: RateLimitConfig) {
  return {
    login: limiter(config.windowMs, config.login),
    emailSend: limiter(config.windowMs, config.emailSend),
    codeCheck: limiter(config.windowMs, config.codeCheck),
    general: limiter(config.windowMs, config.general),
  };
}

/**
 * Limits for logged-in API routes, keyed by user id. These run AFTER requireAuth, so req.userId
 * is set. Per user is fairer than per IP here: students on one campus network share an IP.
 */
export function createUserRateLimiters(config: RateLimitConfig) {
  const byUser = (req: Request) => `user:${req.userId}`;
  return {
    api: limiter(config.windowMs, config.api, byUser),
    uploads: limiter(config.windowMs, config.uploads, byUser),
  };
}
