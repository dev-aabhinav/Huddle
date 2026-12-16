import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, signupAndVerify } from './helpers/app.js';
import { fakePng, type FakeMediaStore } from './helpers/fakeMedia.js';
import { MAX_FRIENDS, User } from '../src/models/User.js';
import { FriendRequest } from '../src/models/FriendRequest.js';

const t = createTestApp();
const { app } = t;

beforeAll(connectTestDb);
afterAll(dropTestDb);

type Session = Awaited<ReturnType<typeof signupAndVerify>>;
const auth = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });
const sendRequest = (from: Session, to: Session) =>
  request(app).post('/api/friends/requests').set(auth(from)).send({ username: to.user.username });
const friendIds = async (s: Session) =>
  (await User.findById(s.user.id))!.friends.map((id) => id.toString());

async function befriend(a: Session, b: Session) {
  const sent = await sendRequest(a, b);
  await request(app).post(`/api/friends/requests/${sent.body.request.id}/accept`).set(auth(b));
}

describe('friend requests', () => {
  it('send → appears in outgoing / incoming → accept → friends on both sides', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);

    const sent = await sendRequest(a, b);
    expect(sent.status).toBe(201);
    expect(sent.body.status).toBe('pending');

    const outgoing = await request(app).get('/api/friends/requests/outgoing').set(auth(a));
    const incoming = await request(app).get('/api/friends/requests/incoming').set(auth(b));
    expect(outgoing.body.items[0].user.id).toBe(b.user.id);
    expect(incoming.body.items[0].user.id).toBe(a.user.id);

    const accepted = await request(app)
      .post(`/api/friends/requests/${sent.body.request.id}/accept`)
      .set(auth(b));
    expect(accepted.status).toBe(200);
    expect(await friendIds(a)).toEqual([b.user.id]);
    expect(await friendIds(b)).toEqual([a.user.id]);
    expect(await FriendRequest.countDocuments({ from: a.user.id })).toBe(0);
  });

  it('auto-accepts when the other person already sent a request', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    await sendRequest(a, b);
    const reverse = await sendRequest(b, a);
    expect(reverse.status).toBe(200);
    expect(reverse.body.status).toBe('friends');
    expect(await friendIds(a)).toContain(b.user.id);
    expect(
      await FriendRequest.countDocuments({ $or: [{ from: a.user.id }, { from: b.user.id }] }),
    ).toBe(0);
  });

  it('rejects duplicates, self-requests, unknown users and existing friends', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    await sendRequest(a, b);
    expect((await sendRequest(a, b)).body.error.code).toBe('REQUEST_EXISTS');
    expect((await sendRequest(a, a)).body.error.code).toBe('CANNOT_FRIEND_SELF');
    const unknown = await request(app)
      .post('/api/friends/requests')
      .set(auth(a))
      .send({ username: 'no_such_user' });
    expect(unknown.status).toBe(404);

    const c = await signupAndVerify(t);
    await befriend(a, c);
    expect((await sendRequest(a, c)).body.error.code).toBe('ALREADY_FRIENDS');
  });

  it('two simultaneous identical requests create only one (unique index)', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    const results = await Promise.all([sendRequest(a, b), sendRequest(a, b), sendRequest(a, b)]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await FriendRequest.countDocuments({ from: a.user.id, to: b.user.id })).toBe(1);
  });

  it('only the recipient can accept or reject; only the sender can cancel', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    const outsider = await signupAndVerify(t);
    const { body } = await sendRequest(a, b);
    const id = body.request.id;

    expect(
      (await request(app).post(`/api/friends/requests/${id}/accept`).set(auth(a))).status,
    ).toBe(404);
    expect(
      (await request(app).post(`/api/friends/requests/${id}/accept`).set(auth(outsider))).status,
    ).toBe(404);
    expect((await request(app).delete(`/api/friends/requests/${id}`).set(auth(b))).status).toBe(
      404,
    );

    expect((await request(app).delete(`/api/friends/requests/${id}`).set(auth(a))).status).toBe(
      204,
    );
    expect(await FriendRequest.countDocuments({ _id: id })).toBe(0);
  });

  it('reject deletes the request without making friends', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    const { body } = await sendRequest(a, b);
    const res = await request(app)
      .post(`/api/friends/requests/${body.request.id}/reject`)
      .set(auth(b));
    expect(res.status).toBe(204);
    expect(await friendIds(a)).toEqual([]);
  });

  it('a malformed request id is a 400, not a 500', async () => {
    const a = await signupAndVerify(t);
    const res = await request(app).post('/api/friends/requests/not-an-id/accept').set(auth(a));
    expect(res.status).toBe(400);
  });

  it('refuses to go over the friend limit', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    const fakeFriends = Array.from({ length: MAX_FRIENDS }, () => new Types.ObjectId());
    await User.updateOne({ _id: a.user.id }, { friends: fakeFriends });
    const res = await sendRequest(b, a);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('FRIEND_LIMIT');
  });
});

describe('friend lists and unfriend', () => {
  it('lists my friends with cursor pagination, sorted by username', async () => {
    const me = await signupAndVerify(t);
    const others = [await signupAndVerify(t), await signupAndVerify(t), await signupAndVerify(t)];
    for (const o of others) await befriend(me, o);

    const first = await request(app).get('/api/friends?limit=2').set(auth(me));
    expect(first.body.items).toHaveLength(2);
    const second = await request(app)
      .get(`/api/friends?limit=2&cursor=${first.body.nextCursor}`)
      .set(auth(me));
    expect(second.body.items).toHaveLength(1);
    expect(second.body.nextCursor).toBeNull();
    const usernames = [...first.body.items, ...second.body.items].map(
      (u: { username: string }) => u.username,
    );
    expect(usernames).toEqual([...usernames].sort());
    expect(usernames.sort()).toEqual(others.map((o) => o.user.username).sort());
  });

  it("hides a friends-only user's friend list from non-friends", async () => {
    const owner = await signupAndVerify(t);
    const stranger = await signupAndVerify(t);
    await request(app).patch('/api/users/me').set(auth(owner)).send({ privacy: 'friends' });
    const res = await request(app)
      .get(`/api/users/${owner.user.username}/friends`)
      .set(auth(stranger));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PROFILE_PRIVATE');
  });

  it('unfriend removes the friendship on both sides and is idempotent', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    await befriend(a, b);
    expect((await request(app).delete(`/api/friends/${b.user.id}`).set(auth(a))).status).toBe(204);
    expect(await friendIds(a)).toEqual([]);
    expect(await friendIds(b)).toEqual([]);
    expect((await request(app).delete(`/api/friends/${b.user.id}`).set(auth(a))).status).toBe(204);
  });
});

describe('GET /api/friends/suggestions', () => {
  it('ranks friends-of-friends by mutual friends and excludes friends, pending and self', async () => {
    const me = await signupAndVerify(t);
    const f1 = await signupAndVerify(t);
    const f2 = await signupAndVerify(t);
    const twoMutual = await signupAndVerify(t);
    const oneMutual = await signupAndVerify(t);
    const pending = await signupAndVerify(t);

    await befriend(me, f1);
    await befriend(me, f2);
    await befriend(f1, twoMutual);
    await befriend(f2, twoMutual);
    await befriend(f1, oneMutual);
    await befriend(f1, pending);
    await sendRequest(me, pending);

    const res = await request(app).get('/api/friends/suggestions').set(auth(me));
    const ids = res.body.items.map((s: { user: { id: string } }) => s.user.id);
    expect(res.body.items[0]).toMatchObject({ user: { id: twoMutual.user.id }, mutualCount: 2 });
    expect(res.body.items[1]).toMatchObject({ user: { id: oneMutual.user.id }, mutualCount: 1 });
    for (const excluded of [me, f1, f2, pending]) expect(ids).not.toContain(excluded.user.id);
  });

  it('fills up with other users when there are no friends-of-friends', async () => {
    const loner = await signupAndVerify(t);
    const res = await request(app).get('/api/friends/suggestions').set(auth(loner));
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((s: { mutualCount: number }) => s.mutualCount === 0)).toBe(true);
  });
});

describe('deleting an account cleans up friendships, requests and the avatar', () => {
  it('removes the user from friends lists and deletes their requests and avatar', async () => {
    const leaving = await signupAndVerify(t);
    const friend = await signupAndVerify(t);
    const requested = await signupAndVerify(t);
    await befriend(leaving, friend);
    await sendRequest(leaving, requested);
    await request(app)
      .put('/api/users/me/avatar')
      .set(auth(leaving))
      .attach('avatar', fakePng(), 'a.png');
    const avatarId = (await User.findById(leaving.user.id))!.avatarPublicId;

    const res = await request(app)
      .delete('/api/auth/account')
      .set(auth(leaving))
      .send({ password: leaving.input.password });
    expect(res.status).toBe(204);
    expect(await friendIds(friend)).toEqual([]);
    expect(await FriendRequest.countDocuments({ from: leaving.user.id })).toBe(0);
    expect((t.media as FakeMediaStore).destroyed).toContain(avatarId);
  });
});
