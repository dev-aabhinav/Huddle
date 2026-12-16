import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp } from './helpers/app.js';

beforeAll(connectTestDb);
afterAll(dropTestDb);

describe('rate limiting on auth endpoints', () => {
  it('returns 429 RATE_LIMITED after the login limit, with standard RateLimit headers', async () => {
    const { app } = createTestApp({ rateLimits: { login: 3 } });
    const attempt = () =>
      request(app).post('/api/auth/login').send({ email: 'x@example.test', password: 'guess' });

    for (let i = 0; i < 3; i += 1) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.headers['ratelimit-policy']).toBeDefined();
  });

  it('limits email-sending endpoints separately', async () => {
    const { app } = createTestApp({ rateLimits: { emailSend: 2 } });
    const send = () =>
      request(app).post('/api/auth/forgot-password').send({ email: 'x@example.test' });
    expect((await send()).status).toBe(202);
    expect((await send()).status).toBe(202);
    expect((await send()).status).toBe(429);
    // Login has its own budget and is unaffected.
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'x@example.test', password: 'guess' });
    expect(loginRes.status).toBe(401);
  });
});
