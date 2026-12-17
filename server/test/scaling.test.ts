import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectRedis, type RedisConnections } from '../src/db/redis.js';
import { createLogger } from '../src/lib/logger.js';
import {
  createMemoryPresence,
  createRedisPresence,
  type PresenceStore,
} from '../src/realtime/presence.js';
import { signupAndVerify } from './helpers/app.js';
import { openDirect } from './helpers/chat.js';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { collect, nextEvent, REDIS_URL_TEST, startRealtimeServer } from './helpers/realtime.js';
import { auth, befriend, type Session } from './helpers/social.js';

/**
 * Two API instances in one test process, sharing MongoDB and Redis, exactly like two containers
 * behind the load balancer (ADR 0007, ADR 0031). Each has its own HTTP server, Socket.IO server,
 * Redis connections and presence instance id. A user connected to instance A must not notice
 * that their friend is on instance B.
 */

// Unique to this file, so other test files using Redis at the same time can't interfere.
const namespace = `test-${randomUUID()}`;
const silent = createLogger({ level: 'silent' });
let a: Awaited<ReturnType<typeof startRealtimeServer>>;
let b: Awaited<ReturnType<typeof startRealtimeServer>>;

beforeAll(async () => {
  await connectTestDb();
  const options = {
    redisNamespace: namespace,
    // Low on purpose: the shared-limit tests below hit them. Nothing else here logs in.
    rateLimits: { login: 3 },
    limits: { messages: 3, windowMs: 60_000 },
  };
  a = await startRealtimeServer(options);
  b = await startRealtimeServer(options);
});
afterAll(async () => {
  await a.close();
  await b.close();
  await dropTestDb();
});

/** Two friends, both signed up through instance A (its outbox holds their codes). */
async function friends(): Promise<[Session, Session]> {
  const x = await signupAndVerify(a);
  const y = await signupAndVerify(a);
  await befriend(a, x, y);
  return [x, y];
}

describe('Socket.IO across instances (Redis adapter)', () => {
  it('a message sent on instance A reaches the friend and my other tab on instance B', async () => {
    const [x, y] = await friends();
    const chatId = await openDirect(a, x, y);
    const xOnA = await a.connect(x.accessToken);
    const xOnB = await b.connect(x.accessToken);
    const yOnB = await b.connect(y.accessToken);
    const forY = nextEvent(yOnB, 'message:new');
    const forMyOtherTab = nextEvent(xOnB, 'message:new');
    const res = await xOnA
      .timeout(2000)
      .emitWithAck('message:send', { chatId, clientMessageId: randomUUID(), text: 'hi from A' });
    expect(res.ok).toBe(true);
    expect((await forY).text).toBe('hi from A');
    expect((await forMyOtherTab).text).toBe('hi from A');
  });

  it('typing is relayed across instances, but not back to the typing tab', async () => {
    const [x, y] = await friends();
    const chatId = await openDirect(a, x, y);
    const xOnA = await a.connect(x.accessToken);
    const yOnB = await b.connect(y.accessToken);
    const typing = nextEvent(yOnB, 'typing');
    const echo = collect(xOnA, 'typing');
    xOnA.emit('typing', { chatId, typing: true });
    expect(await typing).toMatchObject({ chatId, userId: x.user.id, typing: true });
    expect(await echo).toEqual([]);
  });

  it('log out everywhere on instance A closes the sockets held by instance B', async () => {
    const [x] = await friends();
    const xOnB = await b.connect(x.accessToken);
    const closed = new Promise<string>((resolve) => xOnB.once('disconnect', resolve));
    await request(a.app).post('/api/auth/logout-all').set(auth(x)).expect(204);
    expect(await closed).toBe('io server disconnect');
  });
});

describe('presence across instances', () => {
  it('online while ANY tab on any instance is open; offline after the last one', async () => {
    const [x, y] = await friends();
    const yOnA = await a.connect(y.accessToken);

    const online = nextEvent(yOnA, 'presence', (p) => p.userId === x.user.id);
    const xOnB = await b.connect(x.accessToken);
    expect(await online).toMatchObject({ online: true });

    // Second tab on the other instance, then close the first: no "offline" in between.
    const xOnA = await a.connect(x.accessToken);
    const noise = collect(yOnA, 'presence', 400);
    xOnB.disconnect();
    expect((await noise).filter((p) => p.userId === x.user.id)).toEqual([]);

    // presence:get asked on instance B sees x's socket held by instance A.
    const yOnB = await b.connect(y.accessToken);
    const res = await yOnB.timeout(2000).emitWithAck('presence:get', { userIds: [x.user.id] });
    expect(res.ok && res.items[0]?.online).toBe(true);

    const offline = nextEvent(yOnA, 'presence', (p) => p.userId === x.user.id);
    xOnA.disconnect();
    expect(await offline).toMatchObject({ online: false });
  });
});

describe('calls across instances', () => {
  it('caller on A, callee on B: ring, accept, relay signals, hang up', async () => {
    const [x, y] = await friends();
    const xOnA = await a.connect(x.accessToken);
    const yOnB = await b.connect(y.accessToken);

    const ringing = nextEvent(yOnB, 'call:incoming');
    const invited = await xOnA
      .timeout(2000)
      .emitWithAck('call:invite', { calleeId: y.user.id, kind: 'video' });
    if (!invited.ok) throw new Error(invited.error.code);
    const callId = invited.call.id;
    expect((await ringing).id).toBe(callId);

    const accepted = nextEvent(xOnA, 'call:accepted');
    expect(await yOnB.timeout(2000).emitWithAck('call:accept', { callId })).toMatchObject({
      ok: true,
    });
    await accepted;

    // The offer goes A → Redis → B, to the one socket that accepted.
    const offer = nextEvent(yOnB, 'call:signal');
    xOnA.emit('call:signal', { callId, data: { type: 'offer', sdp: 'offer-sdp' } });
    expect(await offer).toEqual({ callId, data: { type: 'offer', sdp: 'offer-sdp' } });

    const ended = nextEvent(xOnA, 'call:ended');
    await yOnB.timeout(2000).emitWithAck('call:hangup', { callId });
    expect(await ended).toMatchObject({ callId, status: 'ended', reason: 'hangup' });
  });

  it('"busy" is seen across instances (the liveness check reaches the other instance)', async () => {
    const [x, y] = await friends();
    const z = await signupAndVerify(a);
    await befriend(a, z, y);
    const xOnA = await a.connect(x.accessToken);
    const yOnB = await b.connect(y.accessToken);
    const zOnA = await a.connect(z.accessToken);
    const invited = await xOnA
      .timeout(2000)
      .emitWithAck('call:invite', { calleeId: y.user.id, kind: 'audio' });
    if (!invited.ok) throw new Error(invited.error.code);
    await yOnB.timeout(2000).emitWithAck('call:accept', { callId: invited.call.id });
    // y's call socket lives on B; instance A must still see that call as live.
    expect(
      await zOnA.timeout(4000).emitWithAck('call:invite', { calleeId: y.user.id, kind: 'audio' }),
    ).toMatchObject({ error: { code: 'BUSY' } });
  });
});

describe('limits shared through Redis', () => {
  it('login attempts count across instances (3 allowed in total, not 3 each)', async () => {
    const body = { email: 'nobody@example.test', password: 'wrong-password' };
    const statuses: number[] = [];
    for (const app of [a.app, b.app, a.app, b.app]) {
      statuses.push((await request(app).post('/api/auth/login').send(body)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
  });

  it('the per-user message limit counts sends on both instances together', async () => {
    const [x, y] = await friends();
    const chatId = await openDirect(a, x, y);
    const onA = await a.connect(x.accessToken);
    const onB = await b.connect(x.accessToken);
    const results = [];
    for (const socket of [onA, onB, onA, onB]) {
      results.push(
        await socket
          .timeout(2000)
          .emitWithAck('message:send', { chatId, clientMessageId: randomUUID(), text: 'x' }),
      );
    }
    expect(results.map((r) => (r.ok ? 'ok' : r.error.code))).toEqual([
      'ok',
      'ok',
      'ok',
      'RATE_LIMITED',
    ]);
  });

  it('readiness reports Redis', async () => {
    const res = await request(b.app).get('/api/health/ready').expect(200);
    expect(res.body.checks).toEqual({ mongo: 'up', redis: 'up' });
  });
});

/**
 * The presence contract, run against BOTH implementations: whatever the store, the first socket
 * means "came online" and the last one "went offline".
 */
describe.each([
  ['memory', async () => ({ p1: createMemoryPresence(), p2: null, close: async () => {} })],
  [
    'redis',
    async () => {
      const ns = `test-${randomUUID()}`;
      const c1 = await connectRedis(REDIS_URL_TEST, silent, ns);
      const c2 = await connectRedis(REDIS_URL_TEST, silent, ns);
      const p1 = createRedisPresence(c1);
      const p2 = createRedisPresence(c2);
      return {
        p1,
        p2,
        close: async () => {
          await p1.close();
          await p2.close();
          await c1.close();
          await c2.close();
        },
      };
    },
  ],
] as const)('presence store contract: %s', (_name, make) => {
  let p1: PresenceStore;
  let p2: PresenceStore | null;
  let close: () => Promise<void>;
  beforeAll(async () => {
    ({ p1, p2, close } = await make());
  });
  afterAll(() => close());

  it('first socket comes online, a second tab changes nothing, last one goes offline', async () => {
    const u = randomUUID();
    const other = p2 ?? p1; // with Redis, the second tab is on another instance
    expect(await p1.connect(u, 's1')).toBe(true);
    expect(await other.connect(u, 's2')).toBe(false);
    expect(await p1.disconnect(u, 's1')).toBe(false);
    expect(await p1.isOnline(u)).toBe(true);
    expect(await other.disconnect(u, 's2')).toBe(true);
    expect(await p1.isOnline(u)).toBe(false);
    // Disconnecting an unknown socket is not "went offline".
    expect(await p1.disconnect(u, 'never-connected')).toBe(false);
  });

  it('many tabs connecting and closing at once: exactly one "online" and one "offline"', async () => {
    const u = randomUUID();
    const stores = [p1, p2 ?? p1];
    const ids = Array.from({ length: 10 }, (_, i) => `tab-${i}`);
    const came = await Promise.all(ids.map((id, i) => stores[i % 2]!.connect(u, id)));
    expect(came.filter(Boolean)).toHaveLength(1);
    const left = await Promise.all(ids.map((id, i) => stores[i % 2]!.disconnect(u, id)));
    expect(left.filter(Boolean)).toHaveLength(1);
  });
});

describe('Redis presence after an instance crash', () => {
  let conns: RedisConnections[] = [];
  afterAll(async () => {
    await Promise.all(conns.map((c) => c.close()));
  });

  it("a dead instance's sockets stop counting once its heartbeat is gone", async () => {
    const ns = `test-${randomUUID()}`;
    conns = await Promise.all([1, 2, 3].map(() => connectRedis(REDIS_URL_TEST, silent, ns)));
    const doomed = createRedisPresence(conns[0]!);
    const survivor = createRedisPresence(conns[1]!);
    const u = randomUUID();
    expect(await doomed.connect(u, 'socket-on-doomed')).toBe(true);
    expect(await survivor.isOnline(u)).toBe(true);

    // From the others' point of view a crash = the heartbeat key disappears while the
    // presence entries stay behind (no disconnect handler ran).
    await doomed.close();
    expect(await conns[2]!.client.hlen(`${ns}:presence:${u}`)).toBe(1);

    const late = createRedisPresence(conns[2]!);
    expect(await late.isOnline(u)).toBe(false);
    expect(await conns[2]!.client.hlen(`${ns}:presence:${u}`)).toBe(0); // cleaned up
    // The user's next connection counts as coming online again.
    expect(await late.connect(u, 'new-socket')).toBe(true);
    await Promise.all([survivor.close(), late.close()]);
  });
});

describe('when Redis goes away', () => {
  it('the instance keeps serving its own sockets, then recovers when Redis is back', async () => {
    // Its own instance and namespace: this test breaks its Redis connection on purpose.
    const ns = `test-${randomUUID()}`;
    const c = await startRealtimeServer({ redisNamespace: ns });
    const outside = await connectRedis(REDIS_URL_TEST, silent, ns);
    try {
      const x = await signupAndVerify(c);
      const y = await signupAndVerify(c);
      await befriend(c, x, y);
      const chatId = await openDirect(c, x, y);
      const xSocket = await c.connect(x.accessToken);
      const ySocket = await c.connect(y.accessToken);

      // Like Redis vanishing: from now on every command on this connection fails at once,
      // including the adapter's fire-and-forget publish of the broadcast below. Unhandled,
      // that failure ends the process (and Vitest reports it as an unhandled rejection).
      c.redis!.client.disconnect();

      const received = nextEvent(ySocket, 'message:new');
      const ack = await xSocket.emitWithAck('message:send', {
        chatId,
        clientMessageId: randomUUID(),
        text: 'still here',
      });
      expect(ack.ok).toBe(true); // the shared message limit fails open
      expect((await received).text).toBe('still here'); // same-instance delivery still works

      // Redis comes back EMPTY (restarted without saved data): nobody is listed as online.
      await outside.client.del(`${ns}:presence:${x.user.id}`, `${ns}:presence:${y.user.id}`);
      expect(await outside.client.exists(`${ns}:presence:${x.user.id}`)).toBe(0);

      // Reconnecting: the open sockets are listed again, and told to catch up on what other
      // instances sent meanwhile (the client runs its catch-up on session:ready).
      const resync = nextEvent(ySocket, 'session:ready');
      await c.redis!.client.connect();
      await resync;
      expect(await c.presence.isOnline(x.user.id)).toBe(true);
      expect(await outside.client.hlen(`${ns}:presence:${y.user.id}`)).toBe(1);
    } finally {
      await c.close();
      await outside.close();
    }
  });
});
