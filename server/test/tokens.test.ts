import { describe, expect, it } from 'vitest';
import { signAccessToken, verifyAccessToken } from '../src/services/tokens.js';
import { randomDigits, safeEqual } from '../src/lib/crypto.js';

const SECRET = 'unit-test-secret-unit-test-secret-1234';

describe('access tokens', () => {
  it('round-trips the user id', () => {
    const token = signAccessToken('abc123', SECRET);
    expect(verifyAccessToken(token, SECRET)).toBe('abc123');
  });

  it('expires after 15 minutes', () => {
    const token = signAccessToken('abc123', SECRET);
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(15 * 60);
  });

  it('rejects a token whose payload was edited', () => {
    const [header, , signature] = signAccessToken('abc123', SECRET).split('.');
    const evilPayload = Buffer.from(
      JSON.stringify({ sub: 'someone-else', iss: 'huddle', aud: 'huddle-api', exp: 9999999999 }),
    ).toString('base64url');
    expect(() => verifyAccessToken(`${header}.${evilPayload}.${signature}`, SECRET)).toThrow();
  });
});

describe('crypto helpers', () => {
  it('randomDigits keeps leading zeros and has the right length', () => {
    for (let i = 0; i < 200; i += 1) expect(randomDigits(6)).toMatch(/^\d{6}$/);
  });

  it('safeEqual compares correctly, including different lengths', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
