import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { createTestApp, signupAndVerify } from './helpers/app.js';
import { fakePng } from './helpers/fakeMedia.js';
import { auth, befriend, type Session } from './helpers/social.js';
import { openDirect, sendText } from './helpers/chat.js';
import { Chat } from '../src/models/Chat.js';
import { Message } from '../src/models/Message.js';

const t = createTestApp();
const { app } = t;

beforeAll(async () => {
  await connectTestDb();
  // Build the unique indexes before tests rely on them (they are created in the background).
  await Promise.all([Chat.init(), Message.init()]);
});
afterAll(dropTestDb);

async function friends(): Promise<[Session, Session]> {
  const a = await signupAndVerify(t);
  const b = await signupAndVerify(t);
  await befriend(t, a, b);
  return [a, b];
}

/** The member entry for `s` in a chat view. */
function memberOf(chat: { members: { user: { id: string }; lastReadSeq: number }[] }, s: Session) {
  return chat.members.find((m) => m.user.id === s.user.id)!;
}

describe('direct chats', () => {
  it('only friends can start one', async () => {
    const a = await signupAndVerify(t);
    const b = await signupAndVerify(t);
    const res = await request(app)
      .post('/api/chats/direct')
      .set(auth(a))
      .send({ username: b.user.username });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_FRIENDS');
  });

  it('is created once: 201 the first time, then 200 with the same chat, from either side', async () => {
    const [a, b] = await friends();
    const first = await request(app)
      .post('/api/chats/direct')
      .set(auth(a))
      .send({ username: b.user.username });
    expect(first.status).toBe(201);
    expect(first.body.chat).toMatchObject({ type: 'direct', name: null, lastSeq: 0 });
    expect(first.body.chat.members).toHaveLength(2);

    const again = await request(app)
      .post('/api/chats/direct')
      .set(auth(b))
      .send({ username: a.user.username });
    expect(again.status).toBe(200);
    expect(again.body.chat.id).toBe(first.body.chat.id);
  });

  it('two people opening it at the same moment still get one chat (unique directKey)', async () => {
    const [a, b] = await friends();
    const ids = await Promise.all([openDirect(t, a, b), openDirect(t, b, a), openDirect(t, a, b)]);
    expect(new Set(ids).size).toBe(1);
    expect(await Chat.countDocuments({ _id: ids[0] })).toBe(1);
  });

  it('rejects a chat with yourself and unknown users', async () => {
    const a = await signupAndVerify(t);
    const self = await request(app)
      .post('/api/chats/direct')
      .set(auth(a))
      .send({ username: a.user.username });
    expect(self.body.error.code).toBe('CANNOT_CHAT_SELF');
    const ghost = await request(app)
      .post('/api/chats/direct')
      .set(auth(a))
      .send({ username: 'nobody_here_123' });
    expect(ghost.status).toBe(404);
  });

  it('after unfriending: history stays readable, new messages are refused', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(t, a, b);
    await sendText(t, a, chatId, 'hi');
    await request(app).delete(`/api/friends/${b.user.id}`).set(auth(a)).expect(204);

    const send = await request(app)
      .post(`/api/chats/${chatId}/messages`)
      .set(auth(b))
      .send({ clientMessageId: randomUUID(), text: 'still there?' });
    expect(send.status).toBe(403);
    expect(send.body.error.code).toBe('NOT_FRIENDS');
    const history = await request(app).get(`/api/chats/${chatId}/messages`).set(auth(b));
    expect(history.body.items.map((m: { text: string }) => m.text)).toEqual(['hi']);
  });
});

describe('groups', () => {
  it('creates a group with friends; everyone in it sees it, outsiders get 404', async () => {
    const [a, b] = await friends();
    const c = await signupAndVerify(t);
    await befriend(t, a, c);
    const outsider = await signupAndVerify(t);

    const res = await request(app)
      .post('/api/chats/group')
      .set(auth(a))
      .send({ name: ' Trip ', memberIds: [b.user.id, c.user.id, b.user.id] });
    expect(res.status).toBe(201);
    expect(res.body.chat).toMatchObject({ type: 'group', name: 'Trip' });
    expect(res.body.chat.members).toHaveLength(3); // duplicates removed, creator added

    const list = await request(app).get('/api/chats').set(auth(c));
    expect(list.body.items.map((x: { id: string }) => x.id)).toContain(res.body.chat.id);
    const peek = await request(app).get(`/api/chats/${res.body.chat.id}`).set(auth(outsider));
    expect(peek.status).toBe(404);
    const read = await request(app)
      .get(`/api/chats/${res.body.chat.id}/messages`)
      .set(auth(outsider));
    expect(read.status).toBe(404);
  });

  it('only friends can be added', async () => {
    const a = await signupAndVerify(t);
    const stranger = await signupAndVerify(t);
    const res = await request(app)
      .post('/api/chats/group')
      .set(auth(a))
      .send({ name: 'x', memberIds: [stranger.user.id] });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('NOT_FRIENDS');
  });

  it('leaving: you lose access; the last member out deletes the group and its messages', async () => {
    const [a, b] = await friends();
    const created = await request(app)
      .post('/api/chats/group')
      .set(auth(a))
      .send({ name: 'pair', memberIds: [b.user.id] });
    const chatId = created.body.chat.id as string;
    await sendText(t, a, chatId, 'hello group');

    await request(app).post(`/api/chats/${chatId}/leave`).set(auth(a)).expect(204);
    expect((await request(app).get(`/api/chats/${chatId}`).set(auth(a))).status).toBe(404);
    const stillThere = await request(app).get(`/api/chats/${chatId}`).set(auth(b));
    expect(stillThere.body.chat.members).toHaveLength(1);

    await request(app).post(`/api/chats/${chatId}/leave`).set(auth(b)).expect(204);
    expect(await Chat.countDocuments({ _id: chatId })).toBe(0);
    expect(await Message.countDocuments({ chat: chatId })).toBe(0);
  });

  it('a direct chat cannot be left', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(t, a, b);
    const res = await request(app).post(`/api/chats/${chatId}/leave`).set(auth(a));
    expect(res.body.error.code).toBe('CANNOT_LEAVE_DIRECT');
  });
});

describe('sending messages (ADR 0021)', () => {
  it('stores a message with seq 1, 2, 3...', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(t, a, b);
    const m1 = await sendText(t, a, chatId, '  one  ');
    const m2 = await sendText(t, b, chatId, 'two');
    expect(m1).toMatchObject({ seq: 1, text: 'one' });
    expect(m2.seq).toBe(2);
  });

  it('a retry with the same clientMessageId returns the stored message (200) and stores nothing new', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(t, a, b);
    const clientMessageId = randomUUID();
    const body = { clientMessageId, text: 'only once' };
    const first = await request(app).post(`/api/chats/${chatId}/messages`).set(auth(a)).send(body);
    const retry = await request(app).post(`/api/chats/${chatId}/messages`).set(auth(a)).send(body);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.body.message.id).toBe(first.body.message.id);
    expect(await Message.countDocuments({ chat: chatId })).toBe(1);
  });

  it('parallel retries of one message still store it once', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(t, a, b);
    const clientMessageId = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => sendText(t, a, chatId, 'burst', clientMessageId)),
    );
    expect(new Set(results.map((m) => m.id)).size).toBe(1);
    expect(await Message.countDocuments({ chat: chatId })).toBe(1);
  });

  it('20 messages sent at once get 20 different seqs (atomic counter)', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(t, a, b);
    const sent = await Promise.all(
      Array.from({ length: 20 }, (_, i) => sendText(t, i % 2 ? a : b, chatId, `m${i}`)),
    );
    const seqs = sent.map((m) => m.seq).sort((x, y) => x - y);
    expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('refuses empty text, a reused clientMessageId in another chat, and non-members', async () => {
    const [a, b] = await friends();
    const c = await signupAndVerify(t);
    await befriend(t, a, c);
    const chatAB = await openDirect(t, a, b);
    const chatAC = await openDirect(t, a, c);

    const empty = await request(app)
      .post(`/api/chats/${chatAB}/messages`)
      .set(auth(a))
      .send({ clientMessageId: randomUUID(), text: '   ' });
    expect(empty.body.error.code).toBe('EMPTY_MESSAGE');

    const id = randomUUID();
    await sendText(t, a, chatAB, 'first', id);
    const reused = await request(app)
      .post(`/api/chats/${chatAC}/messages`)
      .set(auth(a))
      .send({ clientMessageId: id, text: 'other chat' });
    expect(reused.body.error.code).toBe('CLIENT_ID_REUSED');

    const intruder = await request(app)
      .post(`/api/chats/${chatAB}/messages`)
      .set(auth(c))
      .send({ clientMessageId: randomUUID(), text: 'let me in' });
    expect(intruder.status).toBe(404);
  });

  it('sends an image message (multipart) with three image sizes', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(t, a, b);
    const res = await request(app)
      .post(`/api/chats/${chatId}/messages`)
      .set(auth(a))
      .field('clientMessageId', randomUUID())
      .attach('image', fakePng(), 'photo.png');
    expect(res.status).toBe(201);
    expect(res.body.message.text).toBe('');
    expect(res.body.message.image.thumb).toMatch(/^https:\/\/res\.cloudinary\.com\/huddle-test\//);
    const chat = await request(app).get(`/api/chats/${chatId}`).set(auth(b));
    expect(chat.body.chat.lastMessage).toMatchObject({ hasImage: true, seq: 1 });
  });

  it('answers 503 for an image when uploads are not configured', async () => {
    const t2 = createTestApp({ media: null });
    const a = await signupAndVerify(t2);
    const b = await signupAndVerify(t2);
    await befriend(t2, a, b);
    const chatId = await openDirect(t2, a, b);
    const res = await request(t2.app)
      .post(`/api/chats/${chatId}/messages`)
      .set(auth(a))
      .field('clientMessageId', randomUUID())
      .attach('image', fakePng(), 'photo.png');
    expect(res.status).toBe(503);
  });
});

describe('history and catch-up', () => {
  it('pages back with `before` (newest first) and catches up with `after` (oldest first)', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(t, a, b);
    for (let i = 1; i <= 35; i += 1) await sendText(t, a, chatId, `m${i}`);

    const page1 = await request(app).get(`/api/chats/${chatId}/messages`).set(auth(b));
    expect(page1.body.items).toHaveLength(30);
    expect(page1.body.items[0].seq).toBe(35);
    expect(page1.body.items.at(-1).seq).toBe(6);
    expect(page1.body.nextCursor).toBe('6');

    const page2 = await request(app)
      .get(`/api/chats/${chatId}/messages?before=${page1.body.nextCursor}`)
      .set(auth(b));
    expect(page2.body.items.map((m: { seq: number }) => m.seq)).toEqual([5, 4, 3, 2, 1]);
    expect(page2.body.nextCursor).toBeNull();

    // "I last saw seq 30": everything after it, in order.
    const missed = await request(app).get(`/api/chats/${chatId}/messages?after=30`).set(auth(b));
    expect(missed.body.items.map((m: { seq: number }) => m.seq)).toEqual([31, 32, 33, 34, 35]);
    expect(missed.body.nextCursor).toBeNull();

    const both = await request(app)
      .get(`/api/chats/${chatId}/messages?after=1&before=5`)
      .set(auth(b));
    expect(both.status).toBe(400);
  });
});

describe('chat list, unread counts and read receipts', () => {
  it('lists the most recently active chat first, with cursor pages', async () => {
    const a = await signupAndVerify(t);
    const others = [await signupAndVerify(t), await signupAndVerify(t), await signupAndVerify(t)];
    const chatIds: string[] = [];
    for (const o of others) {
      await befriend(t, a, o);
      chatIds.push(await openDirect(t, a, o));
    }
    await sendText(t, a, chatIds[0]!, 'bump the oldest chat');

    const page1 = await request(app).get('/api/chats?limit=2').set(auth(a));
    expect(page1.body.items.map((c: { id: string }) => c.id)).toEqual([chatIds[0], chatIds[2]]);
    const page2 = await request(app)
      .get(`/api/chats?limit=2&cursor=${page1.body.nextCursor}`)
      .set(auth(a));
    expect(page2.body.items.map((c: { id: string }) => c.id)).toEqual([chatIds[1]]);
    expect(page2.body.nextCursor).toBeNull();
  });

  it('unread = lastSeq - my lastReadSeq; reading moves it forward but never back or past the end', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(t, a, b);
    for (let i = 0; i < 3; i += 1) await sendText(t, a, chatId, `m${i}`);

    let chat = (await request(app).get(`/api/chats/${chatId}`).set(auth(b))).body.chat;
    expect(chat.lastSeq - memberOf(chat, b).lastReadSeq).toBe(3);
    expect(memberOf(chat, a).lastReadSeq).toBe(3); // your own messages count as read

    await request(app).post(`/api/chats/${chatId}/read`).set(auth(b)).send({ seq: 2 }).expect(204);
    await request(app).post(`/api/chats/${chatId}/read`).set(auth(b)).send({ seq: 1 }).expect(204);
    await request(app).post(`/api/chats/${chatId}/read`).set(auth(b)).send({ seq: 99 }).expect(204);
    chat = (await request(app).get(`/api/chats/${chatId}`).set(auth(b))).body.chat;
    expect(memberOf(chat, b).lastReadSeq).toBe(2);
    expect(chat.lastSeq - memberOf(chat, b).lastReadSeq).toBe(1);
  });
});

describe('account deletion', () => {
  it('removes direct chats, own group messages, group memberships and their message previews', async () => {
    const [a, b] = await friends();
    const c = await signupAndVerify(t);
    await befriend(t, a, c);
    await befriend(t, b, c);
    const direct = await openDirect(t, a, b);
    await sendText(t, a, direct, 'bye');
    const group = await request(app)
      .post('/api/chats/group')
      .set(auth(b))
      .send({ name: 'g', memberIds: [a.user.id, c.user.id] });
    const groupId = group.body.chat.id as string;
    await sendText(t, a, groupId, 'from a');
    await sendText(t, c, groupId, 'from c');
    await sendText(t, a, groupId, 'a again'); // the group's chat-list preview is now a's text

    await request(app)
      .delete('/api/auth/account')
      .set(auth(a))
      .send({ password: a.input.password })
      .expect(204);

    expect(await Chat.countDocuments({ _id: direct })).toBe(0);
    const history = await request(app).get(`/api/chats/${groupId}/messages`).set(auth(c));
    expect(history.body.items.map((m: { text: string }) => m.text)).toEqual(['from c']);
    const chat = await request(app).get(`/api/chats/${groupId}`).set(auth(c));
    expect(chat.body.chat.members).toHaveLength(2);
    // The preview must not keep showing the deleted user's words.
    expect(chat.body.chat.lastMessage).toBeNull();
  });
});
