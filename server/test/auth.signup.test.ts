import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, latestCode, newUserInput, refreshCookie } from './helpers/app.js';
import { User } from '../src/models/User.js';
import { VerificationCode } from '../src/models/VerificationCode.js';

const t = createTestApp();
const { app, email } = t;

beforeAll(connectTestDb);
afterAll(dropTestDb);

describe('POST /api/auth/signup', () => {
  it('creates an unverified user, stores a hashed password and emails a 6-digit code', async () => {
    const input = newUserInput({ email: '  Mixed.Case@Example.TEST ' });
    const res = await request(app).post('/api/auth/signup').send(input);

    expect(res.status).toBe(201);
    const user = await User.findOne({ email: 'mixed.case@example.test' }).select('+passwordHash');
    expect(user).not.toBeNull();
    expect(user!.emailVerified).toBe(false);
    expect(user!.unverifiedExpiresAt).toBeInstanceOf(Date);
    expect(user!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user!.passwordHash).not.toContain(input.password);
    expect(latestCode(email, 'mixed.case@example.test')).toMatch(/^\d{6}$/);

    // The code is stored only as an HMAC, never in plain text.
    const stored = await VerificationCode.findOne({ user: user!._id });
    expect(stored!.codeHash).not.toBe(latestCode(email, 'mixed.case@example.test'));
  });

  it('rejects invalid input with field-level errors', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ name: '', username: 'No Spaces!', email: 'not-an-email', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const paths = res.body.error.details.map((d: { path: string }) => d.path).sort();
    expect(paths).toEqual(['email', 'name', 'password', 'username']);
  });

  it('ignores fields the client is not allowed to set (mass assignment)', async () => {
    const input = newUserInput();
    await request(app)
      .post('/api/auth/signup')
      .send({ ...input, emailVerified: true });
    const user = await User.findOne({ email: input.email });
    expect(user!.emailVerified).toBe(false);
  });

  it('rejects malformed JSON with 400 INVALID_JSON', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('rejects an email that belongs to a verified account', async () => {
    const input = newUserInput();
    await request(app).post('/api/auth/signup').send(input);
    await request(app)
      .post('/api/auth/verify-email')
      .send({ email: input.email, code: latestCode(email, input.email) });

    const again = await request(app)
      .post('/api/auth/signup')
      .send(newUserInput({ email: input.email }));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects a username taken by someone else', async () => {
    const first = newUserInput();
    await request(app).post('/api/auth/signup').send(first);
    const res = await request(app)
      .post('/api/auth/signup')
      .send(newUserInput({ username: first.username.toUpperCase() }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USERNAME_TAKEN');
  });

  it('lets a pending (unverified) sign-up be repeated, replacing the old details and code', async () => {
    const input = newUserInput();
    await request(app).post('/api/auth/signup').send(input);
    const firstCode = latestCode(email, input.email);

    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...input, name: 'Corrected Name' });
    expect(res.status).toBe(201);
    expect(await User.countDocuments({ email: input.email })).toBe(1);
    expect((await User.findOne({ email: input.email }))!.name).toBe('Corrected Name');

    // Only the newest code works (unless the random code happened to repeat, 1 in a million).
    const secondCode = latestCode(email, input.email);
    if (secondCode !== firstCode) {
      const old = await request(app)
        .post('/api/auth/verify-email')
        .send({ email: input.email, code: firstCode });
      expect(old.status).toBe(400);
    }
  });
});

describe('POST /api/auth/verify-email', () => {
  it('verifies the email, logs the user in and sets an httpOnly refresh cookie', async () => {
    const input = newUserInput();
    await request(app).post('/api/auth/signup').send(input);
    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: input.email, code: latestCode(email, input.email) });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: input.email, emailVerified: true });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(typeof res.body.accessToken).toBe('string');

    const setCookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
    expect(setCookie).toMatch(/huddle_rt=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\/api\/auth/);
    expect(refreshCookie(res)).toMatch(/^huddle_rt=.+/);

    const user = await User.findOne({ email: input.email });
    expect(user!.emailVerified).toBe(true);
    expect(user!.unverifiedExpiresAt).toBeUndefined();
    // The code is single-use.
    expect(await VerificationCode.countDocuments({ user: user!._id })).toBe(0);
  });

  it('rejects a wrong code, and kills the code after 5 wrong attempts', async () => {
    const input = newUserInput();
    await request(app).post('/api/auth/signup').send(input);
    const code = latestCode(email, input.email);
    const wrong = code === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i += 1) {
      const res = await request(app)
        .post('/api/auth/verify-email')
        .send({ email: input.email, code: wrong });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_CODE');
    }
    // Even the right code no longer works.
    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: input.email, code });
    expect(res.status).toBe(400);
  });

  it('cannot be raced: parallel wrong guesses still count against the 5-attempt limit', async () => {
    const input = newUserInput();
    await request(app).post('/api/auth/signup').send(input);
    const code = latestCode(email, input.email);
    const wrong = code === '000000' ? '111111' : '000000';

    await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app).post('/api/auth/verify-email').send({ email: input.email, code: wrong }),
      ),
    );
    const user = await User.findOne({ email: input.email });
    const stored = await VerificationCode.findOne({ user: user!._id });
    expect(stored!.attempts).toBe(5);
  });

  it('rejects an expired code', async () => {
    const input = newUserInput();
    await request(app).post('/api/auth/signup').send(input);
    const user = await User.findOne({ email: input.email });
    await VerificationCode.updateOne(
      { user: user!._id },
      { expiresAt: new Date(Date.now() - 1000) },
    );

    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: input.email, code: latestCode(email, input.email) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
  });

  it('gives the same answer for an unknown email (no account enumeration)', async () => {
    const res = await request(app)
      .post('/api/auth/verify-email')
      .send({ email: 'nobody@example.test', code: '123456' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CODE');
  });
});

describe('POST /api/auth/resend-verification', () => {
  it('sends a new code for a pending account', async () => {
    const input = newUserInput();
    await request(app).post('/api/auth/signup').send(input);
    const before = email.outbox.length;
    const res = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: input.email });
    expect(res.status).toBe(202);
    expect(email.outbox.length).toBe(before + 1);
  });

  it('answers identically for unknown emails and sends nothing', async () => {
    const before = email.outbox.length;
    const res = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: 'ghost@example.test' });
    expect(res.status).toBe(202);
    expect(email.outbox.length).toBe(before);
  });
});
