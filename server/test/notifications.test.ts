import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { signupAndVerify } from './helpers/app.js';
import { auth, befriend, postText } from './helpers/social.js';
import { collect, nextEvent, startRealtimeServer } from './helpers/realtime.js';
import { Notification } from '../src/models/Notification.js';

let s: Awaited<ReturnType<typeof startRealtimeServer>>;

beforeAll(async () => {
  await connectTestDb();
  await Notification.init();
  s = await startRealtimeServer();
});
afterAll(async () => {
  await s.close();
  await dropTestDb();
});

describe('notifications', () => {
  it('a friend request is stored and pushed live; accepting notifies the sender; both get friends:changed', async () => {
    const a = await signupAndVerify(s);
    const b = await signupAndVerify(s);
    const aSocket = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);

    const bNotified = nextEvent(bSocket, 'notification:new');
    const aChanged = nextEvent(aSocket, 'friends:changed');
    const sent = await request(s.app)
      .post('/api/friends/requests')
      .set(auth(a))
      .send({ username: b.user.username });
    expect(await bNotified).toMatchObject({
      type: 'friend_request',
      actor: { id: a.user.id },
      read: false,
    });
    await aChanged;

    const aNotified = nextEvent(aSocket, 'notification:new');
    const bChanged = nextEvent(bSocket, 'friends:changed');
    await request(s.app)
      .post(`/api/friends/requests/${sent.body.request.id}/accept`)
      .set(auth(b))
      .expect(200);
    expect(await aNotified).toMatchObject({ type: 'friend_accepted', actor: { id: b.user.id } });
    await bChanged;
  });

  it('likes and comments notify the post author, once per liker, never for your own post', async () => {
    const author = await signupAndVerify(s);
    const fan = await signupAndVerify(s);
    await befriend(s, author, fan);
    const postId = await postText(s, author, 'notice me');

    for (let i = 0; i < 2; i += 1) {
      await request(s.app).put(`/api/posts/${postId}/like`).set(auth(fan)).expect(200);
      await request(s.app).delete(`/api/posts/${postId}/like`).set(auth(fan)).expect(200);
    }
    await request(s.app).put(`/api/posts/${postId}/like`).set(auth(author)).expect(200);
    await request(s.app)
      .post(`/api/posts/${postId}/comments`)
      .set(auth(fan))
      .send({ text: 'nice' })
      .expect(201);

    const list = await request(s.app).get('/api/notifications').set(auth(author));
    const types = list.body.items.map((n: { type: string }) => n.type);
    // Newest first: the comment, one like from the fan, the friend_accepted from befriend().
    expect(types).toEqual(['post_commented', 'post_liked', 'friend_accepted']);
    expect(list.body.items[0]).toMatchObject({ postId, actor: { id: fan.user.id } });
  });

  it('counts unread, marks all read, and pages with a cursor', async () => {
    const me = await signupAndVerify(s);
    for (let i = 0; i < 3; i += 1) {
      const other = await signupAndVerify(s);
      await request(s.app)
        .post('/api/friends/requests')
        .set(auth(other))
        .send({ username: me.user.username })
        .expect(201);
    }
    const count = await request(s.app).get('/api/notifications/unread-count').set(auth(me));
    expect(count.body).toEqual({ count: 3 });

    const page1 = await request(s.app).get('/api/notifications?limit=2').set(auth(me));
    expect(page1.body.items).toHaveLength(2);
    const page2 = await request(s.app)
      .get(`/api/notifications?limit=2&cursor=${page1.body.nextCursor}`)
      .set(auth(me));
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();

    await request(s.app).post('/api/notifications/read').set(auth(me)).expect(204);
    const after = await request(s.app).get('/api/notifications/unread-count').set(auth(me));
    expect(after.body).toEqual({ count: 0 });
  });

  it('only the recipient gets the push', async () => {
    const a = await signupAndVerify(s);
    const b = await signupAndVerify(s);
    const c = await signupAndVerify(s);
    const cSocket = await s.connect(c.accessToken);
    const cSees = collect(cSocket, 'notification:new');
    await request(s.app)
      .post('/api/friends/requests')
      .set(auth(a))
      .send({ username: b.user.username })
      .expect(201);
    expect(await cSees).toEqual([]);
  });
});
