import { Router, type CookieOptions, type Response } from 'express';
import type { Env } from '../config/env.js';
import { unauthorized } from '../lib/errors.js';
import { requireAllowedOrigin } from '../middleware/checkOrigin.js';
import type { createAuthRateLimiters } from '../middleware/rateLimits.js';
import { authUserId, requireAuth } from '../middleware/requireAuth.js';
import {
  changePasswordSchema,
  deleteAccountSchema,
  emailOnlySchema,
  loginSchema,
  resetPasswordSchema,
  signupSchema,
  verifyEmailSchema,
} from '../schemas/auth.js';
import type { AuthService, Session } from '../services/auth.js';
import { REFRESH_TOKEN_TTL_MS } from '../services/tokens.js';

export const REFRESH_COOKIE = 'huddle_rt';

/**
 * HTTP layer for /api/auth. Each handler: validate input (Zod .parse throws → 400 via the error
 * handler), call the auth service, shape the HTTP response (status code, cookie, JSON).
 * Business rules live in services/auth.ts, not here.
 */
export function createAuthRouter(deps: {
  env: Env;
  auth: AuthService;
  limits: ReturnType<typeof createAuthRateLimiters>;
}): Router {
  const { env, auth, limits } = deps;
  const router = Router();

  // ADR 0011: the refresh token lives ONLY in this cookie.
  const cookieOptions: CookieOptions = {
    httpOnly: true, // JavaScript on the page cannot read it, so XSS cannot steal it
    secure: env.NODE_ENV === 'production', // only sent over HTTPS in production
    sameSite: 'lax', // not sent on cross-site POSTs: blocks CSRF
    path: '/api/auth', // only sent to auth endpoints, not with every API call
    maxAge: REFRESH_TOKEN_TTL_MS,
  };

  /** Successful login-like responses: access token + user in the body, refresh token in the cookie. */
  function sendSession(res: Response, session: Session, status = 200) {
    res.cookie(REFRESH_COOKIE, session.refreshToken, cookieOptions);
    res.status(status).json({ accessToken: session.accessToken, user: session.user });
  }

  function clearRefreshCookie(res: Response) {
    // A cookie is only removed if path (and the other attributes) match the ones it was set with.
    const { maxAge: _maxAge, ...rest } = cookieOptions;
    res.clearCookie(REFRESH_COOKIE, rest);
  }

  const authenticated = requireAuth(env.JWT_ACCESS_SECRET);
  const sameOrigin = requireAllowedOrigin(env.CLIENT_ORIGIN);

  router.post('/signup', limits.emailSend, async (req, res) => {
    await auth.signup(signupSchema.parse(req.body));
    res.status(201).json({ message: 'Account created. Check your email for a verification code.' });
  });

  router.post('/verify-email', limits.codeCheck, async (req, res) => {
    sendSession(res, await auth.verifyEmail(verifyEmailSchema.parse(req.body)));
  });

  // 202 Accepted + the same message whether or not the email exists (no account enumeration).
  router.post('/resend-verification', limits.emailSend, async (req, res) => {
    await auth.resendVerification(emailOnlySchema.parse(req.body).email);
    res.status(202).json({ message: 'If that account needs verifying, a new code is on its way.' });
  });

  router.post('/login', limits.login, async (req, res) => {
    sendSession(res, await auth.login(loginSchema.parse(req.body)));
  });

  router.post('/refresh', limits.general, sameOrigin, async (req, res) => {
    // cookie-parser (app.ts) has already turned the Cookie header into req.cookies.
    const token: unknown = req.cookies?.[REFRESH_COOKIE];
    if (typeof token !== 'string' || token.length === 0) {
      throw unauthorized('REFRESH_MISSING', 'Not logged in');
    }
    try {
      sendSession(res, await auth.refresh(token));
    } catch (err) {
      // A dead refresh token should not keep being sent on every page load.
      clearRefreshCookie(res);
      throw err;
    }
  });

  router.post('/logout', limits.general, sameOrigin, async (req, res) => {
    const token: unknown = req.cookies?.[REFRESH_COOKIE];
    if (typeof token === 'string' && token.length > 0) await auth.logout(token);
    clearRefreshCookie(res);
    // 204 No Content: success, nothing to return. Logout is idempotent: always succeeds.
    res.status(204).end();
  });

  router.post('/logout-all', limits.general, authenticated, async (req, res) => {
    await auth.logoutAll(authUserId(req));
    clearRefreshCookie(res);
    res.status(204).end();
  });

  router.post('/forgot-password', limits.emailSend, async (req, res) => {
    await auth.forgotPassword(emailOnlySchema.parse(req.body).email);
    res
      .status(202)
      .json({ message: 'If an account exists for that email, a reset code is on its way.' });
  });

  router.post('/reset-password', limits.codeCheck, async (req, res) => {
    await auth.resetPassword(resetPasswordSchema.parse(req.body));
    clearRefreshCookie(res);
    res.status(204).end();
  });

  router.post('/change-password', limits.login, authenticated, async (req, res) => {
    sendSession(
      res,
      await auth.changePassword(authUserId(req), changePasswordSchema.parse(req.body)),
    );
  });

  router.get('/me', limits.general, authenticated, async (req, res) => {
    res.json({ user: await auth.me(authUserId(req)) });
  });

  router.delete('/account', limits.login, authenticated, async (req, res) => {
    await auth.deleteAccount(authUserId(req), deleteAccountSchema.parse(req.body).password);
    clearRefreshCookie(res);
    res.status(204).end();
  });

  return router;
}
