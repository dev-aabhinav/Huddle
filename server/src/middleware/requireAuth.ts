import type { Request, RequestHandler } from 'express';
import { unauthorized } from '../lib/errors.js';
import { verifyAccessToken } from '../services/tokens.js';

/**
 * Gate for protected routes: requires "Authorization: Bearer <access token>".
 * On success sets req.userId; on failure throws 401, which the client answers by calling
 * /api/auth/refresh and retrying once.
 *
 * Hostel analogy: the guard at the gate checks your ID card's stamp and expiry date. They don't
 * phone the office for every student (no database lookup); the stamp itself proves it is genuine.
 */
export function requireAuth(secret: string): RequestHandler {
  return (req, _res, next) => {
    const header = req.get('authorization');
    if (!header?.startsWith('Bearer ')) {
      throw unauthorized('AUTH_REQUIRED', 'Log in to continue');
    }
    try {
      req.userId = verifyAccessToken(header.slice('Bearer '.length), secret);
    } catch {
      // Expired, tampered or wrong-audience: the client treats all of them the same way.
      throw unauthorized('TOKEN_INVALID', 'Access token is invalid or expired');
    }
    next();
  };
}

/** Read req.userId in a handler that sits behind requireAuth. */
export function authUserId(req: Request): string {
  if (!req.userId) throw unauthorized('AUTH_REQUIRED', 'Log in to continue');
  return req.userId;
}
