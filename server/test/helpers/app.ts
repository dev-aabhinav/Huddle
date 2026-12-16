import request from 'supertest';
import { expect } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadEnv } from '../../src/config/env.js';
import { createLogger } from '../../src/lib/logger.js';
import type { RateLimitConfig } from '../../src/middleware/rateLimits.js';
import { REFRESH_COOKIE } from '../../src/routes/auth.js';
import { ConsoleEmailSender } from '../../src/services/email/index.js';

/** A complete, valid config for tests. Secrets are fake and only used inside tests. */
export const testEnv = loadEnv({
  NODE_ENV: 'test',
  MONGO_URL: 'mongodb://localhost:27017/unused',
  CLIENT_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdefghijklmnop',
  CODE_HASH_SECRET: 'test-code-secret-0123456789abcdefghijklmnopq',
});

const silentLogger = createLogger({ level: 'silent' });

/**
 * Fresh app with a console email outbox. Rate limits are set very high so ordinary tests never
 * hit them; rateLimit.test.ts passes low limits on purpose.
 */
export function createTestApp(rateLimits: Partial<RateLimitConfig> = {}) {
  const email = new ConsoleEmailSender(silentLogger);
  const app = createApp({
    env: testEnv,
    logger: silentLogger,
    email,
    rateLimits: { login: 1000, emailSend: 1000, codeCheck: 1000, general: 1000, ...rateLimits },
  });
  return { app, email };
}

export type TestApp = ReturnType<typeof createTestApp>;

/** The 6-digit code in the latest email to `to`, like a user reading their inbox. */
export function latestCode(email: ConsoleEmailSender, to: string): string {
  const message = email.lastTo(to);
  const code = message?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error(`No code emailed to ${to}`);
  return code;
}

/** The "huddle_rt=<token>" pair from a response's Set-Cookie header, ready to send back. */
export function refreshCookie(res: request.Response): string {
  const setCookie = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = setCookie?.find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
  if (!cookie) throw new Error('No refresh cookie in response');
  return cookie.split(';')[0]!;
}

let counter = 0;

/** Make unique sign-up details, so tests inside one file never collide. */
export function newUserInput(overrides: Partial<Record<string, string>> = {}) {
  counter += 1;
  return {
    name: `Test User ${counter}`,
    username: `user_${counter}_${Math.random().toString(36).slice(2, 7)}`,
    email: `user${counter}.${Math.random().toString(36).slice(2, 7)}@example.test`,
    password: 'correct horse battery staple',
    ...overrides,
  };
}

/** Sign up + verify: returns a logged-in user with an access token and refresh cookie. */
export async function signupAndVerify({ app, email }: TestApp, overrides = {}) {
  const input = newUserInput(overrides);
  const signup = await request(app).post('/api/auth/signup').send(input);
  expect(signup.status).toBe(201);
  const res = await request(app)
    .post('/api/auth/verify-email')
    .send({ email: input.email, code: latestCode(email, input.email) });
  expect(res.status).toBe(200);
  return {
    input,
    user: res.body.user as { id: string; email: string; username: string },
    accessToken: res.body.accessToken as string,
    cookie: refreshCookie(res),
  };
}
