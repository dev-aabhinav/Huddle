import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { signupAndVerify, testEnv } from './helpers/app.js';
import { auth, befriend, type Session } from './helpers/social.js';
import { openDirect, sendText } from './helpers/chat.js';
import { io as connectClient } from 'socket.io-client';
import { collect, nextEvent, startRealtimeServer, type ClientSocket } from './helpers/realtime.js';
import { Chat } from '../src/models/Chat.js';
import { Message } from '../src/models/Message.js';
import { User } from '../src/models/User.js';

let s: Awaited<ReturnType<typeof startRealtimeServer>>;

beforeAll(async () => {
  await connectTestDb();
  await Promise.all([Chat.init(), Message.init()]);
  s = await startRealtimeServer({ limits: { messages: 5, windowMs: 60_000 } });
});
afterAll(async () => {
  await s.close();
  await dropTestDb();
});

async function friends(): Promise<[Session, Session]> {
  const a = await signupAndVerify(s);
  const b = await signupAndVerify(s);
  await befriend(s, a, b);
  return [a, b];
}

function send(socket: ClientSocket, chatId: string, text: string, clientMessageId = randomUUID()) {
  return socket.timeout(2000).emitWithAck('message:send', { chatId, clientMessageId, text });
}

describe('connecting', () => {
  it('refuses a connection without a token, or with a bad one', async () => {
    expect(await s.connectError(undefined)).toBe('AUTH_REQUIRED');
    expect(await s.connectError('not-a-jwt')).toBe('TOKEN_INVALID');
    const forged = jwt.sign({}, 'some-other-secret-0123456789abcdefghijkl', {
      subject: '0123456789abcdef01234567',
      issuer: 'huddle',
      audience: 'huddle-api',
    });
    expect(await s.connectError(forged)).toBe('TOKEN_INVALID');
  });

  it('closes the socket when its access token expires', async () => {
    const a = await signupAndVerify(s);
    // Same secret and claims as a real token, but valid for 1 second only.
    const shortLived = jwt.sign({}, testEnv.JWT_ACCESS_SECRET, {
      subject: a.user.id,
      issuer: 'huddle',
      audience: 'huddle-api',
      expiresIn: 1,
    });
    const socket = await s.connect(shortLived);
    const reason = await new Promise<string>((resolve) => socket.once('disconnect', resolve));
    expect(reason).toBe('io server disconnect');
  });

  it('"log out everywhere" closes every open socket of that user at once', async () => {
    const a = await signupAndVerify(s);
    const tab1 = await s.connect(a.accessToken);
    const tab2 = await s.connect(a.accessToken);
    const closed = Promise.all([
      new Promise((r) => tab1.once('disconnect', r)),
      new Promise((r) => tab2.once('disconnect', r)),
    ]);
    await request(s.app).post('/api/auth/logout-all').set(auth(a)).expect(204);
    await closed;
  });
});

describe('session:ready', () => {
  it('comes once the socket is in its chat rooms, so nothing sent after it can be missed', async () => {
    const a = await signupAndVerify(s);
    const b = await signupAndVerify(s);
    await befriend(s, a, b);
    const chatId = await openDirect(s, a, b);
    // A raw client (the helper itself waits for session:ready).
    const socket: ClientSocket = connectClient(s.url, {
      auth: { token: b.accessToken },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    try {
      await new Promise<void>((resolve) => socket.once('session:ready', () => resolve()));
      // At this moment the server must already have this socket in the chat's room.
      const inRoom = await s.io.in(`chat:${chatId}`).fetchSockets();
      expect(inRoom.map((x) => x.id)).toContain(socket.id);
      const received = nextEvent(socket, 'message:new');
      await sendText(s, a, chatId, 'sent right after ready');
      expect((await received).text).toBe('sent right after ready');
    } finally {
      socket.disconnect();
    }
  });
});

describe('messages over the socket', () => {
  it('acks the sender with the stored message, then delivers it to the other member and the sender’s other tab', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(s, a, b);
    const aPhone = await s.connect(a.accessToken);
    const aLaptop = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);
    const outsider = await s.connect((await signupAndVerify(s)).accessToken);

    const bGets = nextEvent(bSocket, 'message:new');
    const laptopGets = nextEvent(aLaptop, 'message:new');
    const outsiderGets = collect(outsider, 'message:new');
    const ack = await send(aPhone, chatId, 'hello');

    expect(ack.ok).toBe(true);
    if (!ack.ok) return;
    expect(ack.message).toMatchObject({ seq: 1, text: 'hello', chatId });
    // Persist-then-deliver: what others receive is the stored message, same id and seq.
    expect((await bGets).id).toBe(ack.message.id);
    expect((await laptopGets).id).toBe(ack.message.id);
    expect(await outsiderGets).toEqual([]);
    expect(await Message.countDocuments({ _id: ack.message.id })).toBe(1);
  });

  it('updates the chat preview and my own read marker with the message, storing text as written', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(s, a, b);
    const aSocket = await s.connect(a.accessToken);
    // Text that looks like a MongoDB field path must stay plain text in the preview.
    const first = await send(aSocket, chatId, '$lastSeq');
    const second = await send(aSocket, chatId, '$$m');
    expect(first.ok && second.ok).toBe(true);
    if (!second.ok) return;

    const chat = await Chat.findById(chatId).lean();
    expect(chat?.lastMessage).toMatchObject({ seq: 2, text: '$$m', hasImage: false });
    expect(chat?.lastMessage?.sender?.toString()).toBe(a.user.id);
    const mine = chat?.members.find((m) => m.user.toString() === a.user.id);
    const theirs = chat?.members.find((m) => m.user.toString() === b.user.id);
    expect(mine).toMatchObject({ lastReadSeq: 2, lastDeliveredSeq: 2 });
    expect(theirs).toMatchObject({ lastReadSeq: 0, lastDeliveredSeq: 0 });

    // The live view is built without reading the message back: it must equal the stored one.
    const history = await request(s.app).get(`/api/chats/${chatId}/messages`).set(auth(b));
    expect(history.body.items.find((m: { id: string }) => m.id === second.message.id)).toEqual(
      second.message,
    );
  });

  it('a resend with the same clientMessageId is acked with the same message and broadcast only once', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(s, a, b);
    const aSocket = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);
    const received = collect(bSocket, 'message:new', 500);

    const id = randomUUID();
    const first = await send(aSocket, chatId, 'are you there?', id);
    const retry = await send(aSocket, chatId, 'are you there?', id);
    expect(first.ok && retry.ok).toBe(true);
    if (!first.ok || !retry.ok) return;
    expect(retry.message.id).toBe(first.message.id);
    expect(await received).toHaveLength(1);
  });

  it('answers with an error ack for bad input, non-members and too many messages', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(s, a, b);
    const stranger = await s.connect((await signupAndVerify(s)).accessToken);
    const notMember = await send(stranger, chatId, 'hi');
    expect(notMember).toMatchObject({ ok: false, error: { code: 'CHAT_NOT_FOUND' } });

    const aSocket = await s.connect(a.accessToken);
    const invalid = await aSocket
      .timeout(2000)
      .emitWithAck('message:send', { chatId, clientMessageId: 'not-a-uuid', text: 'x' });
    expect(invalid).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });

    // This server allows 5 messages per user per minute (see beforeAll).
    const results = [];
    for (let i = 0; i < 6; i += 1) results.push(await send(aSocket, chatId, `m${i}`));
    // The invalid message above did not count; 5 succeed, the 6th is refused.
    expect(results.filter((r) => r.ok)).toHaveLength(5);
    expect(results.at(-1)).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
  });

  it('a new chat reaches both users at once (chat:new + room join, no reconnect needed)', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);
    const bSeesChat = nextEvent(bSocket, 'chat:new');
    const chatId = await openDirect(s, a, b);
    expect((await bSeesChat).id).toBe(chatId);

    const bGets = nextEvent(bSocket, 'message:new');
    await send(aSocket, chatId, 'first message');
    expect((await bGets).text).toBe('first message');
  });

  it('image messages sent over REST are broadcast to the room too', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(s, a, b);
    const bSocket = await s.connect(b.accessToken);
    const bGets = nextEvent(bSocket, 'message:new');
    const stored = await sendText(s, a, chatId, 'sent over http');
    expect((await bGets).id).toBe(stored.id);
  });
});

describe('typing, receipts and catch-up', () => {
  it('relays typing to the other member only, and ignores chats you are not in', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(s, a, b);
    const aSocket = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);
    const stranger = await s.connect((await signupAndVerify(s)).accessToken);

    const bSees = nextEvent(bSocket, 'typing');
    const aSees = collect(aSocket, 'typing');
    aSocket.emit('typing', { chatId, typing: true });
    expect(await bSees).toEqual({ chatId, userId: a.user.id, typing: true });
    expect(await aSees).toEqual([]);

    const bSeesStranger = collect(bSocket, 'typing');
    stranger.emit('typing', { chatId, typing: true });
    expect(await bSeesStranger).toEqual([]);
  });

  it('broadcasts read receipts when the position moves forward, once', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(s, a, b);
    const aSocket = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);
    await send(aSocket, chatId, 'one');
    await send(aSocket, chatId, 'two');

    // Wait for the specific event instead of a fixed time window: a slow CI machine can take
    // longer than any window we pick.
    const read = nextEvent(aSocket, 'receipt', (r) => r.lastReadSeq === 2);
    bSocket.emit('message:delivered', { chatId, seq: 2 });
    await bSocket.timeout(2000).emitWithAck('message:read', { chatId, seq: 2 });
    expect(await read).toEqual({ chatId, userId: b.user.id, lastDeliveredSeq: 2, lastReadSeq: 2 });

    // Reading the same position again changes nothing, so nothing is broadcast.
    const repeats = collect(aSocket, 'receipt');
    await bSocket.timeout(2000).emitWithAck('message:read', { chatId, seq: 2 });
    expect(await repeats).toEqual([]);
  });

  it('after going offline, `after=<last seq seen>` returns exactly what was missed', async () => {
    const [a, b] = await friends();
    const chatId = await openDirect(s, a, b);
    const aSocket = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);
    const first = nextEvent(bSocket, 'message:new');
    await send(aSocket, chatId, 'seen');
    const lastSeen = (await first).seq;

    bSocket.disconnect();
    for (const text of ['missed 1', 'missed 2', 'missed 3']) await send(aSocket, chatId, text);

    const res = await request(s.app)
      .get(`/api/chats/${chatId}/messages?after=${lastSeen}`)
      .set(auth(b));
    expect(res.body.items.map((m: { text: string }) => m.text)).toEqual([
      'missed 1',
      'missed 2',
      'missed 3',
    ]);
  });
});

describe('presence', () => {
  it('tells friends when you come online and go offline (with last seen), across tabs', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);

    const online = nextEvent(aSocket, 'presence', (p) => p.userId === b.user.id);
    const bTab1 = await s.connect(b.accessToken);
    expect(await online).toEqual({ userId: b.user.id, online: true, lastSeenAt: null });

    // A second tab is not "coming online" again, and closing one of two tabs is not "offline".
    const noise = collect(aSocket, 'presence');
    const bTab2 = await s.connect(b.accessToken);
    bTab1.disconnect(); // right away, while tab 2's setup may still be reading the database
    expect((await noise).filter((p) => p.userId === b.user.id)).toEqual([]);

    const offline = nextEvent(aSocket, 'presence', (p) => p.userId === b.user.id);
    bTab2.disconnect();
    const info = await offline;
    expect(info.online).toBe(false);
    expect(info.lastSeenAt).not.toBeNull();
    const stored = await User.findById(b.user.id).select('lastSeenAt').lean();
    expect(stored?.lastSeenAt?.toISOString()).toBe(info.lastSeenAt);
  });

  it('presence:get answers for friends only', async () => {
    const [a, b] = await friends();
    const stranger = await signupAndVerify(s);
    await s.connect(b.accessToken);
    await s.connect(stranger.accessToken);
    const aSocket = await s.connect(a.accessToken);
    const res = await aSocket
      .timeout(2000)
      .emitWithAck('presence:get', { userIds: [b.user.id, stranger.user.id] });
    expect(res).toEqual({
      ok: true,
      items: [{ userId: b.user.id, online: true, lastSeenAt: null }],
    });
  });
});

describe('leaving a group', () => {
  it('stops delivery to the person who left and tells the others', async () => {
    const [a, b] = await friends();
    const group = await request(s.app)
      .post('/api/chats/group')
      .set(auth(a))
      .send({ name: 'g', memberIds: [b.user.id] });
    const chatId = group.body.chat.id as string;
    const aSocket = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);

    const aSeesLeave = nextEvent(aSocket, 'chat:member_left');
    const bRemoved = nextEvent(bSocket, 'chat:removed');
    await request(s.app).post(`/api/chats/${chatId}/leave`).set(auth(b)).expect(204);
    expect(await aSeesLeave).toEqual({ chatId, userId: b.user.id });
    expect(await bRemoved).toEqual({ chatId });

    const bAfter = collect(bSocket, 'message:new');
    await send(aSocket, chatId, 'b should not see this');
    expect(await bAfter).toEqual([]);
  });
});
