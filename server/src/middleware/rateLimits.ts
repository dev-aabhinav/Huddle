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
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  windowMs: 15 * 60 * 1000,
  login: 10,
  emailSend: 5,
  codeCheck: 10,
  general: 100,
};

function limiter(windowMs: number, limit: number): RateLimitRequestHandler {
  return rateLimit({
    windowMs,
    limit,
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
