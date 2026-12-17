import request from 'supertest';
import { expect } from 'vitest';
import { buildApp } from '../../src/app.js';
import { loadEnv } from '../../src/config/env.js';
import { createLogger } from '../../src/lib/logger.js';
import type { RateLimitConfig } from '../../src/middleware/rateLimits.js';
import { REFRESH_COOKIE } from '../../src/routes/auth.js';
import { ConsoleEmailSender } from '../../src/services/email/index.js';
import type { MediaStore } from '../../src/services/media/index.js';
import { FakeMediaStore } from './fakeMedia.js';
import type { RedisConnections } from '../../src/db/redis.js';

/** A complete, valid config for tests. Secrets are fake and only used inside tests. */
export const testEnv = loadEnv({
  NODE_ENV: 'test',
  MONGO_URL: 'mongodb://localhost:27017/unused',
  CLIENT_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdefghijklmnop',
  CODE_HASH_SECRET: 'test-code-secret-0123456789abcdefghijklmnopq',
  // Fake Cloudinary account: only the cloud name is used, to build image URLs.
  CLOUDINARY_CLOUD_NAME: 'huddle-test',
  CLOUDINARY_API_KEY: 'fake-key',
  CLOUDINARY_API_SECRET: 'fake-secret',
});

const silentLogger = createLogger({ level: 'silent' });

/**
 * Fresh app with a console email outbox and a fake media store. Rate limits are set very high so
 * ordinary tests never hit them; rate-limit tests pass low limits on purpose. Pass
 * `media: null` to simulate Cloudinary not being configured.
 */
export function createTestApp(
  options: {
    rateLimits?: Partial<RateLimitConfig>;
    media?: MediaStore | null;
    callRingMs?: number;
    redis?: RedisConnections | null;
  } = {},
) {
  const email = new ConsoleEmailSender(silentLogger);
  const media = options.media === undefined ? new FakeMediaStore() : options.media;
  const { app, hub, chats, calls } = buildApp({
    env: testEnv,
    logger: silentLogger,
    email,
    media,
    callRingMs: options.callRingMs,
    redis: options.redis ?? null,
    rateLimits: {
      login: 1000,
      emailSend: 1000,
      codeCheck: 1000,
      general: 1000,
      api: 10_000,
      uploads: 1000,
      ...options.rateLimits,
    },
  });
  return { app, email, media, hub, chats, calls };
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
