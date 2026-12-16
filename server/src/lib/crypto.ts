import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/**
 * A random, unguessable token, e.g. a refresh token. 32 bytes = 256 bits of randomness from the
 * operating system's secure generator; base64url makes it safe to put in a cookie or URL.
 */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * SHA-256 hex digest. Used for refresh tokens: they are already 256 random bits, so a fast hash
 * is enough (nobody can brute-force 2^256 guesses), and it lets us look tokens up by hash.
 */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Keyed hash (HMAC-SHA256). Used for 6-digit codes: there are only 1,000,000 possible codes, so
 * a plain SHA-256 of a leaked code could be reversed by trying all of them in a second. Without
 * the secret key, the HMAC cannot be recomputed, so a database leak alone reveals nothing.
 */
export function hmacSha256(secret: string, value: string): string {
  return createHmac('sha256', secret).update(value).digest('hex');
}

/** A random numeric code with leading zeros kept, e.g. "004821". crypto.randomInt is unbiased. */
export function randomDigits(length = 6): string {
  return randomInt(0, 10 ** length)
    .toString()
    .padStart(length, '0');
}

/**
 * Compare two strings in constant time. A normal === stops at the first different character,
 * so its timing leaks how many leading characters matched; an attacker measuring response times
 * could guess a secret one character at a time. timingSafeEqual always compares every byte.
 */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}
