import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, latestCode, refreshCookie, signupAndVerify } from './helpers/app.js';
import { User } from '../src/models/User.js';
import { RefreshToken } from '../src/models/RefreshToken.js';
import { VerificationCode } from '../src/models/VerificationCode.js';

const t = createTestApp();
const { app, email } = t;
const ORIGIN = 'http://localhost:5173';
const NEW_PASSWORD = 'a brand new passphrase';

beforeAll(connectTestDb);
afterAll(dropTestDb);

const login = (emailAddress: string, password: string) =>
  request(app).post('/api/auth/login').send({ email: emailAddress, password });
const refresh = (cookie: string) =>
  request(app).post('/api/auth/refresh').set('Origin', ORIGIN).set('Cookie', cookie);

describe('forgot + reset password', () => {
  it('emails a reset code, sets the new password and logs out every session', async () => {
    const { input, cookie } = await signupAndVerify(t);

    const forgot = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: input.email });
    expect(forgot.status).toBe(202);
    const code = latestCode(email, input.email);
    expect(email.lastTo(input.email)!.subject).toMatch(/reset/i);

    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: input.email, code, newPassword: NEW_PASSWORD });
    expect(reset.status).toBe(204);

    expect((await login(input.email, input.password)).status).toBe(401);
    expect((await login(input.email, NEW_PASSWORD)).status).toBe(200);
    expect((await refresh(cookie)).status).toBe(401);
  });

  it('answers the same for unknown emails and sends nothing', async () => {
    const before = email.outbox.length;
    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'nobody@example.test' });
    expect(res.status).toBe(202);
    expect(email.outbox.length).toBe(before);
  });

  it('a verify-email code cannot be used to reset the password', async () => {
    const { input } = await signupAndVerify(t);
    const user = await User.findOne({ email: input.email });
    // Plant a verify_email code we know, then try it on the reset endpoint.
    const { issueCode } = await import('../src/services/codes.js');
    const { testEnv } = await import('./helpers/app.js');
    const code = await issueCode(user!._id, 'verify_email', testEnv.CODE_HASH_SECRET);

    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: input.email, code, newPassword: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
  });

  it('rejects a weak new password', async () => {
    const { input } = await signupAndVerify(t);
    await request(app).post('/api/auth/forgot-password').send({ email: input.email });
    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ email: input.email, code: latestCode(email, input.email), newPassword: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('POST /api/auth/change-password', () => {
  it('changes the password, logs out other sessions and returns a fresh session', async () => {
    const { input, accessToken, cookie: oldCookie } = await signupAndVerify(t);
    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: input.password, newPassword: NEW_PASSWORD });

    expect(res.status).toBe(200);
    expect(typeof res.body.accessToken).toBe('string');
    expect((await refresh(oldCookie)).status).toBe(401);
    expect((await refresh(refreshCookie(res))).status).toBe(200);
    expect((await login(input.email, NEW_PASSWORD)).status).toBe(200);
  });

  it('rejects a wrong current password with 400 (not 401)', async () => {
    const { accessToken } = await signupAndVerify(t);
    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: 'not my password', newPassword: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('WRONG_PASSWORD');
  });

  it('requires authentication', async () => {
    const res = await request(app)
      .post('/api/auth/change-password')
      .send({ currentPassword: 'x', newPassword: NEW_PASSWORD });
    expect(res.status).toBe(401);
  });
});

describe('DELETE /api/auth/account', () => {
  it('deletes the user, their sessions and codes after re-entering the password', async () => {
    const { input, accessToken, user } = await signupAndVerify(t);
    const res = await request(app)
      .delete('/api/auth/account')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: input.password });

    expect(res.status).toBe(204);
    expect(await User.countDocuments({ _id: user.id })).toBe(0);
    expect(await RefreshToken.countDocuments({ user: user.id })).toBe(0);
    expect(await VerificationCode.countDocuments({ user: user.id })).toBe(0);
    expect((await login(input.email, input.password)).status).toBe(401);

    // The still-unexpired access token now points at nobody.
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('USER_NOT_FOUND');
  });

  it('refuses without the correct password', async () => {
    const { accessToken, user } = await signupAndVerify(t);
    const res = await request(app)
      .delete('/api/auth/account')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ password: 'wrong' });
    expect(res.status).toBe(400);
    expect(await User.countDocuments({ _id: user.id })).toBe(1);
  });
});
