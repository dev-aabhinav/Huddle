import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { signupAndVerify, testEnv } from './helpers/app.js';
import { auth, befriend, type Session } from './helpers/social.js';
import { collect, nextEvent, startRealtimeServer, type ClientSocket } from './helpers/realtime.js';
import { Call } from '../src/models/Call.js';
import { Notification } from '../src/models/Notification.js';
import { iceServersFor } from '../src/services/iceServers.js';

/** Calls ring for 400 ms here instead of 30 s, so the timeout test is quick. */
const RING_MS = 400;
let s: Awaited<ReturnType<typeof startRealtimeServer>>;

beforeAll(async () => {
  await connectTestDb();
  await Promise.all([Call.init(), Notification.init()]);
  s = await startRealtimeServer({ callRingMs: RING_MS, limits: { signals: 5, windowMs: 60_000 } });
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

function invite(socket: ClientSocket, calleeId: string, kind: 'audio' | 'video' = 'video') {
  return socket.timeout(2000).emitWithAck('call:invite', { calleeId, kind });
}

/** a calls b; b's tab answers. Returns both sockets and the call id. */
async function connectedCall() {
  const [a, b] = await friends();
  const aSocket = await s.connect(a.accessToken);
  const bSocket = await s.connect(b.accessToken);
  const ringing = nextEvent(bSocket, 'call:incoming');
  const res = await invite(aSocket, b.user.id);
  if (!res.ok) throw new Error(res.error.code);
  const callId = res.call.id;
  await ringing;
  const accepted = nextEvent(aSocket, 'call:accepted');
  expect(await bSocket.timeout(2000).emitWithAck('call:accept', { callId })).toEqual({ ok: true });
  await accepted;
  return { a, b, aSocket, bSocket, callId };
}

describe('ringing', () => {
  it('rings every tab of the callee with the call as they see it', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);
    const bTab1 = await s.connect(b.accessToken);
    const bTab2 = await s.connect(b.accessToken);
    const rings = Promise.all([
      nextEvent(bTab1, 'call:incoming'),
      nextEvent(bTab2, 'call:incoming'),
    ]);

    const res = await invite(aSocket, b.user.id, 'audio');
    expect(res).toMatchObject({
      ok: true,
      call: { kind: 'audio', status: 'ringing', direction: 'outgoing', peer: { id: b.user.id } },
    });
    const [ring1, ring2] = await rings;
    expect(ring1).toMatchObject({
      direction: 'incoming',
      peer: { id: a.user.id },
      status: 'ringing',
    });
    expect(ring2.id).toBe(ring1.id);
  });

  it('refuses strangers, yourself and bad input', async () => {
    const a = await signupAndVerify(s);
    const stranger = await signupAndVerify(s);
    const aSocket = await s.connect(a.accessToken);
    await s.connect(stranger.accessToken);
    expect(await invite(aSocket, stranger.user.id)).toMatchObject({
      error: { code: 'NOT_FRIENDS' },
    });
    expect(await invite(aSocket, a.user.id)).toMatchObject({ error: { code: 'CANNOT_CALL_SELF' } });
    const bad = await aSocket
      .timeout(2000)
      .emitWithAck('call:invite', { calleeId: stranger.user.id, kind: 'hologram' as 'video' });
    expect(bad).toMatchObject({ error: { code: 'VALIDATION_FAILED' } });
  });

  it('an offline friend gets a missed call (history + notification), the caller an error', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);
    expect(await invite(aSocket, b.user.id)).toMatchObject({ error: { code: 'UNAVAILABLE' } });
    expect(await Call.findOne({ caller: a.user.id }).lean()).toMatchObject({ status: 'missed' });
    expect(
      await Notification.countDocuments({ user: b.user.id, type: 'call_missed', actor: a.user.id }),
    ).toBe(1);
  });

  it('nobody answers: missed after the ring time, both sides told', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);
    const res = await invite(aSocket, b.user.id);
    if (!res.ok) throw new Error('invite failed');
    // call:ended goes out before the notification is stored (no ack here to wait for), so wait
    // for notification:new too: counting right away raced with the insert and failed sometimes.
    const [forA, forB, note] = await Promise.all([
      nextEvent(aSocket, 'call:ended'),
      nextEvent(bSocket, 'call:ended'),
      nextEvent(bSocket, 'notification:new'),
    ]);
    expect(forA).toEqual({ callId: res.call.id, status: 'missed', reason: 'timeout' });
    expect(forB.reason).toBe('timeout');
    expect(note).toMatchObject({ type: 'call_missed', actor: { id: a.user.id } });
    expect(await Notification.countDocuments({ user: b.user.id, type: 'call_missed' })).toBe(1);
  });

  it('declining ends it for both; the caller cancelling makes it missed', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);
    const bSocket = await s.connect(b.accessToken);

    const first = await invite(aSocket, b.user.id);
    if (!first.ok) throw new Error('invite failed');
    const declined = nextEvent(aSocket, 'call:ended');
    await bSocket.timeout(2000).emitWithAck('call:decline', { callId: first.call.id });
    expect(await declined).toMatchObject({ status: 'declined', reason: 'declined' });

    const second = await invite(aSocket, b.user.id);
    if (!second.ok) throw new Error('invite failed');
    const cancelled = nextEvent(bSocket, 'call:ended');
    await aSocket.timeout(2000).emitWithAck('call:hangup', { callId: second.call.id });
    expect(await cancelled).toMatchObject({ status: 'missed', reason: 'cancelled' });
    // Declined calls don't notify; cancelled ones do (the callee missed it).
    expect(await Notification.countDocuments({ user: b.user.id, type: 'call_missed' })).toBe(1);
  });
});

describe('answering', () => {
  it('tells the calling tab to start, and stops the callee’s other tabs ringing', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);
    const bPhone = await s.connect(b.accessToken);
    const bLaptop = await s.connect(b.accessToken);
    const res = await invite(aSocket, b.user.id);
    if (!res.ok) throw new Error('invite failed');
    const callId = res.call.id;

    const accepted = nextEvent(aSocket, 'call:accepted');
    const laptopStops = nextEvent(bLaptop, 'call:ended');
    const phoneHears = collect(bPhone, 'call:ended');
    await bPhone.timeout(2000).emitWithAck('call:accept', { callId });
    expect(await accepted).toEqual({ callId });
    expect(await laptopStops).toMatchObject({ callId, reason: 'answered_elsewhere' });
    expect(await phoneHears).toEqual([]);

    // A second answer (the laptop, a moment too late) is refused.
    expect(await bLaptop.timeout(2000).emitWithAck('call:accept', { callId })).toMatchObject({
      ok: false,
      error: { code: 'CALL_NOT_RINGING' },
    });
  });

  it('only the callee can answer or decline, and only participants can hang up', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);
    await s.connect(b.accessToken);
    const stranger = await s.connect((await signupAndVerify(s)).accessToken);
    const res = await invite(aSocket, b.user.id);
    if (!res.ok) throw new Error('invite failed');
    const callId = res.call.id;
    expect(await stranger.timeout(2000).emitWithAck('call:accept', { callId })).toMatchObject({
      error: { code: 'CALL_NOT_FOUND' },
    });
    expect(await aSocket.timeout(2000).emitWithAck('call:accept', { callId })).toMatchObject({
      error: { code: 'CALL_NOT_RINGING' },
    });
    expect(await stranger.timeout(2000).emitWithAck('call:decline', { callId })).toMatchObject({
      error: { code: 'CALL_NOT_FOUND' },
    });
    expect(await aSocket.timeout(2000).emitWithAck('call:decline', { callId })).toMatchObject({
      error: { code: 'NOT_CALLEE' },
    });
    expect(await stranger.timeout(2000).emitWithAck('call:hangup', { callId })).toMatchObject({
      error: { code: 'CALL_NOT_FOUND' },
    });
    // None of that changed anything: the call is still ringing.
    expect((await Call.findById(callId))?.status).toBe('ringing');
  });
});

describe('WebRTC signaling relay', () => {
  it('passes offer, answer and ICE candidates between the two call tabs only', async () => {
    const { b, aSocket, bSocket, callId } = await connectedCall();
    const bOtherTab = await s.connect(b.accessToken);
    const otherTabHears = collect(bOtherTab, 'call:signal');

    const offer = { type: 'offer' as const, sdp: 'v=0 fake offer' };
    const bGetsOffer = nextEvent(bSocket, 'call:signal');
    aSocket.emit('call:signal', { callId, data: offer });
    expect(await bGetsOffer).toEqual({ callId, data: offer });

    const candidate = {
      type: 'candidate' as const,
      candidate: {
        candidate: 'candidate:1 1 udp 1 10.0.0.1 5000 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    };
    const aGetsCandidate = nextEvent(aSocket, 'call:signal');
    bSocket.emit('call:signal', { callId, data: candidate });
    expect(await aGetsCandidate).toEqual({ callId, data: candidate });

    expect(await otherTabHears).toEqual([]);
  });

  it('refuses signals from outsiders, other tabs, oversized SDP, and floods', async () => {
    const { b, aSocket, bSocket, callId } = await connectedCall();
    const bOtherTab = await s.connect(b.accessToken);
    const stranger = await s.connect((await signupAndVerify(s)).accessToken);
    const relayed = collect(aSocket, 'call:signal');
    const offer = { type: 'offer' as const, sdp: 'v=0' };

    // Signals have no ack; nothing must arrive at the other side.
    stranger.emit('call:signal', { callId, data: offer });
    bOtherTab.emit('call:signal', { callId, data: offer });
    bSocket.emit('call:signal', { callId, data: { type: 'offer', sdp: 'x'.repeat(20_001) } });
    expect(await relayed).toEqual([]);

    // This server allows 5 signals per socket per minute (see beforeAll).
    const flood = collect(aSocket, 'call:signal');
    for (let i = 0; i < 8; i += 1) bSocket.emit('call:signal', { callId, data: offer });
    expect(await flood).toHaveLength(5);
  });
});

describe('ending', () => {
  it('either side hangs up: ended for both, with the time it was answered', async () => {
    const { a, aSocket, bSocket, callId } = await connectedCall();
    const forA = nextEvent(aSocket, 'call:ended');
    await bSocket.timeout(2000).emitWithAck('call:hangup', { callId });
    expect(await forA).toEqual({ callId, status: 'ended', reason: 'hangup' });

    const history = await request(s.app).get('/api/calls').set(auth(a)).expect(200);
    expect(history.body.items[0]).toMatchObject({
      id: callId,
      status: 'ended',
      direction: 'outgoing',
    });
    expect(history.body.items[0].answeredAt).not.toBeNull();
    expect(history.body.items[0].endedAt).not.toBeNull();
  });

  it('a tab in the call disconnecting ends the call for the other side', async () => {
    const { aSocket, bSocket, callId } = await connectedCall();
    const forA = nextEvent(aSocket, 'call:ended');
    bSocket.disconnect();
    expect(await forA).toEqual({ callId, status: 'ended', reason: 'disconnected' });
  });

  it('a busy callee: the second caller gets BUSY, the attempt is recorded', async () => {
    const { b } = await connectedCall();
    const c = await signupAndVerify(s);
    await befriend(s, c, b);
    const cSocket = await s.connect(c.accessToken);
    expect(await invite(cSocket, b.user.id)).toMatchObject({ error: { code: 'BUSY' } });
    expect(await Call.findOne({ caller: c.user.id }).lean()).toMatchObject({ status: 'busy' });
  });

  it('a call left "ongoing" by a crashed server does not make people busy forever', async () => {
    const [a, b] = await friends();
    // As if a server died mid-call: the record says ongoing, but those sockets no longer exist.
    await Call.create({
      caller: a.user.id,
      callee: b.user.id,
      participants: [a.user.id, b.user.id],
      kind: 'video',
      status: 'ongoing',
      callerSocket: 'gone-1',
      calleeSocket: 'gone-2',
      answeredAt: new Date(),
    });
    const aSocket = await s.connect(a.accessToken);
    await s.connect(b.accessToken);
    expect(await invite(aSocket, b.user.id)).toMatchObject({ ok: true });
    expect(await Call.countDocuments({ caller: a.user.id, status: 'ended' })).toBe(1);
  });
});

describe('REST: history and ICE servers', () => {
  it('lists my calls newest first with direction and peer, paged by cursor', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);
    await invite(aSocket, b.user.id); // b is offline: missed
    await invite(aSocket, b.user.id);
    await invite(aSocket, b.user.id);

    const page1 = await request(s.app).get('/api/calls?limit=2').set(auth(b)).expect(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.items[0]).toMatchObject({
      direction: 'incoming',
      status: 'missed',
      peer: { id: a.user.id },
    });
    const page2 = await request(s.app)
      .get(`/api/calls?limit=2&cursor=${page1.body.nextCursor}`)
      .set(auth(b))
      .expect(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
  });

  it('gives STUN only when no TURN server is configured, and needs a login', async () => {
    const a = await signupAndVerify(s);
    const res = await request(s.app).get('/api/calls/ice-servers').set(auth(a)).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.iceServers).toEqual([{ urls: testEnv.STUN_URLS }]);
    await request(s.app).get('/api/calls/ice-servers').expect(401);
  });

  it('TURN credentials: expiring username and an HMAC the TURN server can check', () => {
    const env = {
      STUN_URLS: ['stun:stun.example.com:3478'],
      TURN_URLS: ['turn:turn.example.com:3478?transport=udp'],
      TURN_SECRET: 'a-turn-secret-of-at-least-32-characters!',
      TURN_TTL_SECONDS: 600,
    };
    const now = Date.UTC(2026, 11, 17, 12, 0, 0);
    const { iceServers, ttlSeconds } = iceServersFor(env, 'user123', now);
    const turn = iceServers[1]!;
    expect(ttlSeconds).toBe(600);
    expect(turn.username).toBe(`${now / 1000 + 600}:user123`);
    // What coturn does with its copy of the secret:
    const expected = createHmac('sha1', env.TURN_SECRET).update(turn.username!).digest('base64');
    expect(turn.credential).toBe(expected);
  });
});

describe('refreshing a socket’s token', () => {
  function tokenFor(userId: string, expiresIn: number) {
    return jwt.sign({}, testEnv.JWT_ACCESS_SECRET, {
      subject: userId,
      issuer: 'huddle',
      audience: 'huddle-api',
      expiresIn,
    });
  }

  it('a fresh token keeps the socket open past the old one’s expiry', async () => {
    const a = await signupAndVerify(s);
    const socket = await s.connect(tokenFor(a.user.id, 1));
    const res = await socket
      .timeout(2000)
      .emitWithAck('auth:refresh', { token: tokenFor(a.user.id, 900) });
    expect(res.ok).toBe(true);
    // The first token expired after 1 s; wait past that.
    await new Promise((r) => setTimeout(r, 1500));
    expect(socket.connected).toBe(true);
  });

  it('refuses another user’s token and an invalid one', async () => {
    const a = await signupAndVerify(s);
    const b = await signupAndVerify(s);
    const socket = await s.connect(a.accessToken);
    expect(
      await socket.timeout(2000).emitWithAck('auth:refresh', { token: b.accessToken }),
    ).toMatchObject({ error: { code: 'WRONG_USER' } });
    expect(await socket.timeout(2000).emitWithAck('auth:refresh', { token: 'nope' })).toMatchObject(
      { error: { code: 'TOKEN_INVALID' } },
    );
  });
});

describe('account deletion', () => {
  it('removes the call history on both sides', async () => {
    const [a, b] = await friends();
    const aSocket = await s.connect(a.accessToken);
    await invite(aSocket, b.user.id);
    await request(s.app)
      .delete('/api/auth/account')
      .set(auth(a))
      .send({ password: a.input.password })
      .expect(204);
    const history = await request(s.app).get('/api/calls').set(auth(b)).expect(200);
    expect(history.body.items).toEqual([]);
  });
});
