import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, refreshCookie, signupAndVerify } from './helpers/app.js';
import { RefreshToken } from '../src/models/RefreshToken.js';
import { REFRESH_REUSE_GRACE_MS } from '../src/services/tokens.js';

const t = createTestApp();
const { app } = t;
const ORIGIN = 'http://localhost:5173';

beforeAll(connectTestDb);
afterAll(dropTestDb);

const refresh = (cookie: string) =>
  request(app).post('/api/auth/refresh').set('Origin', ORIGIN).set('Cookie', cookie);

/** Pretend a token was used long ago, past the grace window, without waiting in the test. */
async function ageUsedTokens(userId: string) {
  await RefreshToken.updateMany(
    { user: userId, usedAt: { $ne: null } },
    { usedAt: new Date(Date.now() - REFRESH_REUSE_GRACE_MS - 1000) },
  );
}

describe('POST /api/auth/refresh', () => {
  it('rotates: returns a new access token and a NEW refresh cookie', async () => {
    const { cookie } = await signupAndVerify(t);
    const res = await refresh(cookie);
    expect(res.status).toBe(200);
    expect(typeof res.body.accessToken).toBe('string');
    expect(refreshCookie(res)).not.toBe(cookie);

    // The new token works for the next refresh.
    expect((await refresh(refreshCookie(res))).status).toBe(200);
  });

  it('stores only hashes of refresh tokens', async () => {
    const { cookie, user } = await signupAndVerify(t);
    const raw = cookie.split('=')[1]!;
    const stored = await RefreshToken.find({ user: user.id });
    expect(stored.length).toBeGreaterThan(0);
    for (const row of stored) expect(row.tokenHash).not.toBe(raw);
  });

  it('detects reuse of an old token and revokes the whole session family', async () => {
    const { cookie: first, user } = await signupAndVerify(t);
    const second = refreshCookie(await refresh(first));
    await ageUsedTokens(user.id);

    // Someone replays the first (already used) token: probably stolen.
    const replay = await refresh(first);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_REUSED');

    // The legitimate user's newer token was revoked too: everyone must log in again.
    const legit = await refresh(second);
    expect(legit.status).toBe(401);
  });

  it('allows a just-used token within the grace window (two tabs refreshing at once)', async () => {
    const { cookie } = await signupAndVerify(t);
    const [a, b] = await Promise.all([refresh(cookie), refresh(cookie)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    // Both new tokens keep working.
    expect((await refresh(refreshCookie(a))).status).toBe(200);
    expect((await refresh(refreshCookie(b))).status).toBe(200);
  });

  it('rejects an expired refresh token', async () => {
    const { cookie, user } = await signupAndVerify(t);
    await RefreshToken.updateMany({ user: user.id }, { expiresAt: new Date(Date.now() - 1000) });
    const res = await refresh(cookie);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_EXPIRED');
  });

  it('returns 401 REFRESH_MISSING without a cookie', async () => {
    const res = await request(app).post('/api/auth/refresh').set('Origin', ORIGIN);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_MISSING');
  });

  it('refuses requests from another origin (CSRF defence)', async () => {
    const { cookie } = await signupAndVerify(t);
    const res = await request(app)
      .post('/api/auth/refresh')
      .set('Origin', 'https://evil.example')
      .set('Cookie', cookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BAD_ORIGIN');
  });
});

describe('logout', () => {
  it('POST /logout revokes the refresh token and clears the cookie', async () => {
    const { cookie } = await signupAndVerify(t);
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie);
    expect(res.status).toBe(204);
    expect((res.headers['set-cookie'] as unknown as string[]).join(';')).toMatch(/huddle_rt=;/);
    expect((await refresh(cookie)).status).toBe(401);
  });

  it('POST /logout without a cookie still succeeds (idempotent)', async () => {
    const res = await request(app).post('/api/auth/logout').set('Origin', ORIGIN);
    expect(res.status).toBe(204);
  });

  it('POST /logout-all revokes every session of the user', async () => {
    const { cookie: deviceA, accessToken, input } = await signupAndVerify(t);
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: input.email, password: input.password });
    const deviceB = refreshCookie(login);

    const res = await request(app)
      .post('/api/auth/logout-all')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(204);
    expect((await refresh(deviceA)).status).toBe(401);
    expect((await refresh(deviceB)).status).toBe(401);
  });
});
