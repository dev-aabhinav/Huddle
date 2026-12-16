import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, newUserInput, signupAndVerify } from './helpers/app.js';
import { User } from '../src/models/User.js';

const t = createTestApp();
const { app } = t;

beforeAll(connectTestDb);
afterAll(dropTestDb);

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Make two users friends through the real endpoints. */
async function befriend(
  a: { accessToken: string },
  b: { accessToken: string; user: { username: string } },
) {
  const sent = await request(app)
    .post('/api/friends/requests')
    .set(auth(a.accessToken))
    .send({ username: b.user.username });
  await request(app)
    .post(`/api/friends/requests/${sent.body.request.id}/accept`)
    .set(auth(b.accessToken));
}

describe('all /api/users routes require login', () => {
  it('returns 401 without a token', async () => {
    expect((await request(app).get('/api/users/search?q=a')).status).toBe(401);
    expect((await request(app).patch('/api/users/me').send({ bio: 'x' })).status).toBe(401);
  });
});

describe('GET /api/users/:username (profile and privacy)', () => {
  it('shows bio and friend count of a public profile, with the relationship', async () => {
    const viewer = await signupAndVerify(t);
    const owner = await signupAndVerify(t);
    await request(app).patch('/api/users/me').set(auth(owner.accessToken)).send({ bio: 'Hello!' });

    const res = await request(app)
      .get(`/api/users/${owner.user.username}`)
      .set(auth(viewer.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      username: owner.user.username,
      bio: 'Hello!',
      detailsVisible: true,
      friendCount: 0,
    });
    expect(res.body.user.email).toBeUndefined();
    expect(res.body.relationship).toBe('none');
  });

  it('hides bio and friend count of a friends-only profile from non-friends', async () => {
    const viewer = await signupAndVerify(t);
    const owner = await signupAndVerify(t);
    await request(app)
      .patch('/api/users/me')
      .set(auth(owner.accessToken))
      .send({ bio: 'secret', privacy: 'friends' });

    const res = await request(app)
      .get(`/api/users/${owner.user.username}`)
      .set(auth(viewer.accessToken));
    expect(res.body.user.detailsVisible).toBe(false);
    expect(res.body.user).not.toHaveProperty('bio');
    expect(res.body.user).not.toHaveProperty('friendCount');
    // Name and username are always visible (needed to send a friend request).
    expect(res.body.user.name).toBeDefined();

    await befriend(viewer, owner);
    const asFriend = await request(app)
      .get(`/api/users/${owner.user.username}`)
      .set(auth(viewer.accessToken));
    expect(asFriend.body.user.bio).toBe('secret');
    expect(asFriend.body.relationship).toBe('friends');
  });

  it('reports request_sent / request_received with the request id', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    const sent = await request(app)
      .post('/api/friends/requests')
      .set(auth(a.accessToken))
      .send({ username: b.user.username });

    const fromA = await request(app).get(`/api/users/${b.user.username}`).set(auth(a.accessToken));
    const fromB = await request(app).get(`/api/users/${a.user.username}`).set(auth(b.accessToken));
    expect(fromA.body).toMatchObject({
      relationship: 'request_sent',
      requestId: sent.body.request.id,
    });
    expect(fromB.body).toMatchObject({
      relationship: 'request_received',
      requestId: sent.body.request.id,
    });
  });

  it('returns relationship "self" for your own profile', async () => {
    const me = await signupAndVerify(t);
    const res = await request(app).get(`/api/users/${me.user.username}`).set(auth(me.accessToken));
    expect(res.body.relationship).toBe('self');
  });

  it('returns 404 for unknown or unverified users', async () => {
    const me = await signupAndVerify(t);
    const pending = newUserInput();
    await request(app).post('/api/auth/signup').send(pending);
    expect(
      (await request(app).get('/api/users/nobody_here').set(auth(me.accessToken))).status,
    ).toBe(404);
    expect(
      (await request(app).get(`/api/users/${pending.username}`).set(auth(me.accessToken))).status,
    ).toBe(404);
  });
});

describe('PATCH /api/users/me', () => {
  it('updates name, bio, privacy and username, and returns the account', async () => {
    const me = await signupAndVerify(t);
    const newUsername = `renamed_${Date.now() % 100000}`;
    const res = await request(app).patch('/api/users/me').set(auth(me.accessToken)).send({
      name: 'New Name',
      bio: '  trimmed  ',
      privacy: 'friends',
      username: newUsername.toUpperCase(),
    });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      name: 'New Name',
      bio: 'trimmed',
      privacy: 'friends',
      username: newUsername,
    });
  });

  it('rejects a username that is taken', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    const res = await request(app)
      .patch('/api/users/me')
      .set(auth(b.accessToken))
      .send({ username: a.user.username });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USERNAME_TAKEN');
  });

  it('rejects an empty body, a too-long bio and bad privacy values', async () => {
    const me = await signupAndVerify(t);
    for (const body of [{}, { bio: 'x'.repeat(161) }, { privacy: 'everyone' }]) {
      const res = await request(app).patch('/api/users/me').set(auth(me.accessToken)).send(body);
      expect(res.status).toBe(400);
    }
  });

  it('ignores fields that are not editable (email, emailVerified, friends)', async () => {
    const me = await signupAndVerify(t);
    await request(app)
      .patch('/api/users/me')
      .set(auth(me.accessToken))
      .send({ bio: 'ok', email: 'hacker@example.test', friends: ['000000000000000000000000'] });
    const stored = await User.findById(me.user.id);
    expect(stored!.email).toBe(me.input.email);
    expect(stored!.friends).toHaveLength(0);
  });
});

describe('GET /api/users/search', () => {
  it('matches the start of any name word or the username, case-insensitively', async () => {
    const me = await signupAndVerify(t);
    const target = await signupAndVerify(t, { name: 'Asha Zelinski' });
    const byLast = await request(app).get('/api/users/search?q=ZELIN').set(auth(me.accessToken));
    expect(byLast.body.items.map((u: { id: string }) => u.id)).toContain(target.user.id);
    const byUser = await request(app)
      .get(`/api/users/search?q=${target.user.username.slice(0, 8)}`)
      .set(auth(me.accessToken));
    expect(byUser.body.items.map((u: { id: string }) => u.id)).toContain(target.user.id);
  });

  it('does not return yourself or unverified users', async () => {
    const me = await signupAndVerify(t, { name: 'Quorra Selfsearch' });
    await request(app)
      .post('/api/auth/signup')
      .send(newUserInput({ name: 'Quorra Pending' }));
    const res = await request(app).get('/api/users/search?q=quorra').set(auth(me.accessToken));
    expect(res.body.items).toHaveLength(0);
  });

  it('treats regex characters literally', async () => {
    const me = await signupAndVerify(t);
    const res = await request(app).get('/api/users/search?q=.*').set(auth(me.accessToken));
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(0);
  });

  it('paginates with a cursor without repeating or skipping anyone', async () => {
    const me = await signupAndVerify(t);
    const created = [];
    for (let i = 0; i < 5; i += 1)
      created.push(await signupAndVerify(t, { name: `Pagey Person${i}` }));

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const url: string = `/api/users/search?q=pagey&limit=2${cursor ? `&cursor=${cursor}` : ''}`;
      const res: request.Response = await request(app).get(url).set(auth(me.accessToken));
      seen.push(...res.body.items.map((u: { id: string }) => u.id));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen.sort()).toEqual(created.map((c) => c.user.id).sort());
  });

  it('rejects a tampered cursor with 400 INVALID_CURSOR', async () => {
    const me = await signupAndVerify(t);
    const res = await request(app)
      .get('/api/users/search?q=a&cursor=not-a-cursor')
      .set(auth(me.accessToken));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_CURSOR');
  });
});
