import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, newUserInput, signupAndVerify, testEnv } from './helpers/app.js';

const t = createTestApp();
const { app } = t;

beforeAll(connectTestDb);
afterAll(dropTestDb);

describe('POST /api/auth/login', () => {
  it('logs in with the right password (email is case-insensitive)', async () => {
    const { input } = await signupAndVerify(t);
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: input.email.toUpperCase(), password: input.password });
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(input.email);
    expect(typeof res.body.accessToken).toBe('string');
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const { input } = await signupAndVerify(t);
    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: input.email, password: 'wrong password!' });
    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.test', password: 'wrong password!' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
  });

  it('refuses an unverified account (only after the password is correct)', async () => {
    const input = newUserInput();
    await request(app).post('/api/auth/signup').send(input);
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: input.email, password: input.password });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });
});

describe('GET /api/auth/me (protected route)', () => {
  it('returns the user for a valid access token', async () => {
    const { accessToken, user } = await signupAndVerify(t);
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(user.id);
  });

  it('returns 401 AUTH_REQUIRED without a token', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('AUTH_REQUIRED');
  });

  it('returns 401 TOKEN_INVALID for an expired token', async () => {
    const { user } = await signupAndVerify(t);
    // exp in the past: jwt.sign lets us set the timestamps directly.
    const past = Math.floor(Date.now() / 1000) - 60;
    const expired = jwt.sign(
      { sub: user.id, iat: past - 900, exp: past, iss: 'huddle', aud: 'huddle-api' },
      testEnv.JWT_ACCESS_SECRET,
    );
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_INVALID');
  });

  it('returns 401 for a token signed with another secret', async () => {
    const { user } = await signupAndVerify(t);
    const forged = jwt.sign({}, 'attacker-secret-attacker-secret-1234', {
      subject: user.id,
      issuer: 'huddle',
      audience: 'huddle-api',
      expiresIn: 900,
    });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  it('returns 401 for an unsigned "alg: none" token', async () => {
    const { user } = await signupAndVerify(t);
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ sub: user.id, iss: 'huddle', aud: 'huddle-api', exp: 9999999999 }),
    ).toString('base64url');
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${header}.${payload}.`);
    expect(res.status).toBe(401);
  });
});
