import type { RequestHandler } from 'express';
import { forbidden } from '../lib/errors.js';

/**
 * Extra CSRF defence for the endpoints that act on the refresh COOKIE (refresh, logout).
 *
 * CSRF = another website making the victim's browser send a request to us; the browser attaches
 * our cookie automatically. Browsers always send an Origin header on such cross-site POSTs, and
 * a page cannot fake it. So: if Origin is present and is not our frontend, refuse.
 * A missing Origin means a non-browser client (curl, tests), which cannot ride a user's cookie.
 * SameSite=Lax on the cookie is the first defence; this is the second (defence in depth).
 */
export function requireAllowedOrigin(allowedOrigin: string): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get('origin');
    if (origin && origin !== allowedOrigin) {
      throw forbidden('BAD_ORIGIN', 'Request origin is not allowed');
    }
    next();
  };
}
