import jwt from 'jsonwebtoken';
import type { Types } from 'mongoose';
import { RefreshToken } from '../models/RefreshToken.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { unauthorized } from '../lib/errors.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Two tabs opened at the same moment both send the same refresh cookie. The first rotates it;
 * without a grace period the second would look like a replayed (stolen) token and log the user
 * out everywhere. Within this window a just-used token may rotate once more (ADR 0023).
 */
export const REFRESH_REUSE_GRACE_MS = 10_000;

const ISSUER = 'huddle';
const AUDIENCE = 'huddle-api';

// ---------------------------------------------------------------------------------------------
// Access tokens: short-lived JWTs, verified without touching the database (ADR 0010).
// ---------------------------------------------------------------------------------------------

/**
 * A JWT is three base64url parts: header.payload.signature. The payload is readable by anyone
 * (it is NOT encrypted), so it holds only the user id ("sub" = subject). The signature is an
 * HMAC of header+payload with our secret: changing any byte of the payload breaks it.
 */
export function signAccessToken(userId: string, secret: string): string {
  return jwt.sign({}, secret, {
    subject: userId,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithm: 'HS256',
  });
}

/** Returns the user id, or throws if the token is forged, expired or meant for something else. */
export function verifyAccessToken(token: string, secret: string): string {
  return verifyAccessTokenClaims(token, secret).userId;
}

/**
 * Same checks, also returning when the token expires. The socket server uses the expiry to close
 * a connection when its token runs out (a socket stays open for hours; the token lasts 15 minutes).
 */
export function verifyAccessTokenClaims(
  token: string,
  secret: string,
): { userId: string; expiresAt: Date } {
  const payload = jwt.verify(token, secret, {
    // Pin the algorithm. Never let the token's own header choose it: that is how "alg: none"
    // and algorithm-confusion attacks forge tokens.
    algorithms: ['HS256'],
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  if (typeof payload === 'string' || !payload.sub || !payload.exp) {
    throw new Error('Access token has no subject or expiry');
  }
  // exp is in seconds since 1970 (JWT standard); Date wants milliseconds.
  return { userId: payload.sub, expiresAt: new Date(payload.exp * 1000) };
}

// ---------------------------------------------------------------------------------------------
// Refresh tokens: long-lived, random, stored as a hash, rotated on every use.
// ---------------------------------------------------------------------------------------------

/** Create and store a new refresh token. Returns the RAW token (goes into the cookie only). */
export async function issueRefreshToken(
  userId: Types.ObjectId | string,
  family: string = randomToken(16),
): Promise<string> {
  const token = randomToken();
  await RefreshToken.create({
    tokenHash: sha256(token),
    user: userId,
    family,
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
  });
  return token;
}

/**
 * Exchange a refresh token for a new one ("rotation"). Each token works once.
 *
 *   valid and unused       → mark used, issue a new token in the same family
 *   used < 10 s ago        → concurrent tab refresh: issue another new token, no alarm
 *   used longer ago        → replay of an old token = likely theft: revoke the whole family
 *   revoked / expired / unknown → 401
 */
export async function rotateRefreshToken(
  rawToken: string,
): Promise<{ userId: string; refreshToken: string }> {
  const now = new Date();
  const stored = await RefreshToken.findOne({ tokenHash: sha256(rawToken) });

  if (!stored || stored.revokedAt) {
    throw unauthorized('REFRESH_INVALID', 'Session is no longer valid, please log in again');
  }
  // TTL deletion is lazy (about once a minute), so we check expiry ourselves.
  if (stored.expiresAt <= now) {
    throw unauthorized('REFRESH_EXPIRED', 'Session expired, please log in again');
  }

  const userId = stored.user.toString();

  if (stored.usedAt) {
    if (now.getTime() - stored.usedAt.getTime() <= REFRESH_REUSE_GRACE_MS) {
      return { userId, refreshToken: await issueRefreshToken(stored.user, stored.family) };
    }
    await RefreshToken.updateMany(
      { family: stored.family, revokedAt: null },
      { $set: { revokedAt: now } },
    );
    throw unauthorized(
      'REFRESH_REUSED',
      'Session was revoked for your safety, please log in again',
    );
  }

  // Atomic "claim": the filter only matches if usedAt is still null, so if two requests race,
  // exactly one of them flips it. The loser got here within milliseconds of the winner, which
  // is the concurrent-tab case above, so it also gets a fresh token instead of an error.
  await RefreshToken.updateOne({ _id: stored._id, usedAt: null }, { $set: { usedAt: now } });
  return { userId, refreshToken: await issueRefreshToken(stored.user, stored.family) };
}

/** Logout on this device: the token (and only it) stops working. */
export async function revokeRefreshToken(rawToken: string): Promise<void> {
  await RefreshToken.updateOne(
    { tokenHash: sha256(rawToken), revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}

/** Logout everywhere: used by "log out all devices", password change/reset. */
export async function revokeAllRefreshTokens(userId: string): Promise<void> {
  await RefreshToken.updateMany(
    { user: userId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  );
}
