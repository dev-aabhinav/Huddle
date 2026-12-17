/**
 * Socket.IO load test against the two-instance stack (deploy/docker-compose.scale.yml).
 * ALL TRAFFIC IS SYNTHETIC LOAD-TEST TRAFFIC: generated users talking to each other, no real users.
 *
 * What it does:
 *   1. Seeds USERS synthetic, verified users straight into the stack's MongoDB (port 27018) and
 *      makes them friends in pairs (0-1, 2-3, ...). Signing up 1,000 users through the API would
 *      only test the sign-up rate limits.
 *   2. Mints each user a normal 15-minute access token with the stack's (local placeholder) JWT
 *      secret, then opens each pair's direct chat through the real REST API (POST /api/chats/direct).
 *   3. Opens one WebSocket per user THROUGH NGINX (http://localhost:8080), in batches. Nginx spreads
 *      WebSocket connections across api1 and api2 (deploy/nginx.conf), so about half of the pairs
 *      talk across instances, through the Redis adapter.
 *   4. Every user sends RATE messages per second to their partner for DURATION seconds (random
 *      start offset, so sends are spread out). The per-user message limit is 30 per 10 s; the
 *      default rate (1/s) stays well under it.
 *   5. Measures, on one clock (this process):
 *        delivery latency  sender's emit  ->  partner's `message:new`   (the number that matters)
 *        ack latency       sender's emit  ->  ack (message stored in MongoDB, ADR 0021)
 *      Percentiles are exact (all samples sorted), not estimated from buckets.
 *   6. Counts errors: failed connections, error acks, ack timeouts, and messages acked but never
 *      delivered to the partner (drops). Reads Redis presence to show which instance each socket
 *      landed on.
 *   7. Deletes everything it created.
 *
 * Run (repo root, scale stack up):
 *   USERS=500 RATE=1 DURATION=60 npx tsx bench/socket-load.mts
 *
 * The generator runs on the same machine as the servers, so they compete for CPU: the results
 * are a lower bound for this machine, not a capacity figure for a real deployment. The event loop
 * delay of this process is printed too: if it is high, the latencies include the generator's own
 * queueing.
 */
import { randomUUID } from 'node:crypto';
import { cpus, totalmem } from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Redis } from 'ioredis';
import { io, type Socket } from 'socket.io-client';
import { Chat } from '../server/src/models/Chat.js';
import { Message } from '../server/src/models/Message.js';
import { User } from '../server/src/models/User.js';
import { signAccessToken } from '../server/src/services/tokens.js';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8080';
const MONGO_URL = process.env.MONGO_URL_LOAD ?? 'mongodb://localhost:27018/huddle_scale';
const REDIS_URL = process.env.REDIS_URL_LOAD ?? 'redis://localhost:6380';
// Same default as deploy/docker-compose.scale.yml. A local placeholder, never a real secret.
const JWT_SECRET = process.env.JWT_ACCESS_SECRET ?? 'local-scale-demo-jwt-secret-0123456789abcdef';

const USERS = even(Number(process.env.USERS ?? 200));
const RATE = Number(process.env.RATE ?? 1); // messages per second, per user
const DURATION_S = Number(process.env.DURATION ?? 60);
const CONNECT_BATCH = Number(process.env.CONNECT_BATCH ?? 50);
const ACK_TIMEOUT_MS = 10_000;
const DRAIN_MS = 5_000; // after the last send, how long to wait for deliveries
const PREFIX = 'lt_'; // every seeded username starts with this, so cleanup is exact

function even(n: number): number {
  return n % 2 === 0 ? n : n + 1;
}

/** Exact percentile (nearest rank) over sorted samples. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

function summary(samples: number[]) {
  const s = [...samples].sort((a, b) => a - b);
  return {
    count: s.length,
    p50: percentile(s, 50),
    p95: percentile(s, 95),
    p99: percentile(s, 99),
    max: s.at(-1) ?? NaN,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- seed ------------------------------------------------------------------------------------

async function cleanup(): Promise<void> {
  const users = await User.find({ username: { $regex: `^${PREFIX}` } })
    .select('_id')
    .lean();
  const ids = users.map((u) => u._id);
  const chats = await Chat.find({ 'members.user': { $in: ids } })
    .select('_id')
    .lean();
  await Message.deleteMany({ chat: { $in: chats.map((c) => c._id) } });
  await Chat.deleteMany({ _id: { $in: chats.map((c) => c._id) } });
  await User.deleteMany({ _id: { $in: ids } });
}

interface LoadUser {
  id: string;
  username: string;
  token: string;
  partner: number;
  chatId?: string;
  socket?: Socket;
}

async function seed(): Promise<LoadUser[]> {
  const run = Date.now().toString(36);
  const docs = Array.from({ length: USERS }, (_, i) => {
    const username = `${PREFIX}${run}_${i}`; // at most 20 characters
    return {
      _id: new User.base.Types.ObjectId(),
      name: `Load test ${i}`,
      username,
      email: `${username}@loadtest.invalid`,
      // Never used to log in (tokens are minted directly); not a real hash of anything.
      passwordHash: 'load-test-user-no-login',
      emailVerified: true,
    };
  });
  // Pairs are friends: (0,1), (2,3), ...
  for (let i = 0; i < USERS; i += 2) {
    Object.assign(docs[i], { friends: [docs[i + 1]._id] });
    Object.assign(docs[i + 1], { friends: [docs[i]._id] });
  }
  await User.insertMany(docs);
  return docs.map((d, i) => ({
    id: d._id.toString(),
    username: d.username,
    token: signAccessToken(d._id.toString(), JWT_SECRET),
    partner: i % 2 === 0 ? i + 1 : i - 1,
  }));
}

async function openChats(users: LoadUser[]): Promise<void> {
  for (let i = 0; i < users.length; i += 2) {
    const res = await fetch(`${BASE_URL}/api/chats/direct`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${users[i].token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ username: users[i + 1].username }),
    });
    if (!res.ok) throw new Error(`open chat failed: ${res.status} ${await res.text()}`);
    const { chat } = (await res.json()) as { chat: { id: string } };
    users[i].chatId = chat.id;
    users[i + 1].chatId = chat.id;
  }
}

// ---- connect ---------------------------------------------------------------------------------

let connectFailures = 0;
const connectErrors = new Map<string, number>();
const connectMs: number[] = [];

function connect(user: LoadUser): Promise<void> {
  return new Promise((resolve) => {
    const started = performance.now();
    const socket = io(BASE_URL, {
      transports: ['websocket'], // what browsers end up on; also what Nginx balances per connection
      auth: { token: user.token },
      reconnection: false,
      timeout: 20_000,
    });
    const fail = (err: Error) => {
      connectFailures++;
      connectErrors.set(err.message, (connectErrors.get(err.message) ?? 0) + 1);
      socket.close();
      resolve();
    };
    socket.once('connect_error', fail);
    // Ready = in its rooms (the same signal the real client waits for before catching up).
    socket.once('session:ready', () => {
      socket.off('connect_error', fail);
      connectMs.push(performance.now() - started);
      user.socket = socket;
      resolve();
    });
  });
}

// ---- run -------------------------------------------------------------------------------------

const deliveryMs: number[] = [];
const ackMs: number[] = [];
let sent = 0;
let ackOk = 0;
let ackErrors = 0;
let ackTimeouts = 0;
let unexpectedDisconnects = 0;
const errorCodes = new Map<string, number>();
const inFlight = new Map<string, { sentAt: number; acked: boolean; to: string }>();

function listen(user: LoadUser): void {
  user.socket!.on('message:new', (message: { clientMessageId: string; sender: { id: string } }) => {
    // The sender's own other sockets would also get it; only the partner's copy counts.
    if (message.sender?.id === user.id) return;
    const entry = inFlight.get(message.clientMessageId);
    if (!entry || entry.to !== user.id) return;
    deliveryMs.push(performance.now() - entry.sentAt);
    inFlight.delete(message.clientMessageId);
  });
  user.socket!.on('disconnect', (reason) => {
    if (reason !== 'io client disconnect') unexpectedDisconnects++;
  });
}

function send(user: LoadUser, partner: LoadUser): void {
  const clientMessageId = randomUUID();
  const sentAt = performance.now();
  inFlight.set(clientMessageId, { sentAt, acked: false, to: partner.id });
  sent++;
  user
    .socket!.timeout(ACK_TIMEOUT_MS)
    .emit(
      'message:send',
      { chatId: user.chatId, clientMessageId, text: 'load test message' },
      (err: Error | null, ack: { ok: boolean; error?: { code: string } }) => {
        const entry = inFlight.get(clientMessageId);
        if (err) {
          ackTimeouts++;
          inFlight.delete(clientMessageId);
          return;
        }
        if (!ack.ok) {
          ackErrors++;
          const code = ack.error?.code ?? 'UNKNOWN';
          errorCodes.set(code, (errorCodes.get(code) ?? 0) + 1);
          inFlight.delete(clientMessageId);
          return;
        }
        ackOk++;
        ackMs.push(performance.now() - sentAt);
        if (entry) entry.acked = true;
      },
    );
}

/** Which API instance each user's socket is on, from the shared presence hash (ADR 0031). */
async function instancesOf(users: LoadUser[]): Promise<(string | undefined)[]> {
  const redis = new Redis(REDIS_URL);
  const pipeline = redis.pipeline();
  for (const u of users) pipeline.hvals(`huddle:presence:${u.id}`);
  const replies = (await pipeline.exec()) ?? [];
  await redis.quit();
  return replies.map(([, values]) => (values as string[])[0]);
}

async function main(): Promise<void> {
  const mongoose = User.base;
  await mongoose.connect(MONGO_URL);
  await cleanup();

  const users = await seed();
  await openChats(users);

  const t0 = performance.now();
  for (let i = 0; i < users.length; i += CONNECT_BATCH) {
    await Promise.all(users.slice(i, i + CONNECT_BATCH).map(connect));
  }
  const connectWallMs = performance.now() - t0;
  const connected = users.filter((u) => u.socket);
  const instances = await instancesOf(users);
  const spread: Record<string, number> = {};
  for (const id of instances) if (id) spread[id] = (spread[id] ?? 0) + 1;
  let crossInstancePairs = 0;
  for (let i = 0; i < users.length; i += 2) {
    if (instances[i] && instances[i + 1] && instances[i] !== instances[i + 1]) crossInstancePairs++;
  }
  for (const u of connected) listen(u);

  const loop = monitorEventLoopDelay({ resolution: 1 });
  loop.enable();
  const cpuBefore = process.cpuUsage();

  // Each connected user sends every 1/RATE s, starting at a random offset in the first period.
  const periodMs = 1000 / RATE;
  const runStart = performance.now();
  const timers: NodeJS.Timeout[] = [];
  for (const u of connected) {
    const partner = users[u.partner];
    if (!partner.socket) continue;
    const start = setTimeout(() => {
      send(u, partner);
      timers.push(setInterval(() => send(u, partner), periodMs));
    }, Math.random() * periodMs);
    timers.push(start);
  }
  await sleep(DURATION_S * 1000);
  for (const t of timers) clearInterval(t);
  const sendWindowS = (performance.now() - runStart) / 1000;
  await sleep(DRAIN_MS);
  loop.disable();
  const cpu = process.cpuUsage(cpuBefore);

  const dropped = [...inFlight.values()].filter((e) => e.acked).length;
  const pendingNoAck = [...inFlight.values()].filter((e) => !e.acked).length;
  const failed = ackErrors + ackTimeouts + dropped + pendingNoAck;

  const result = {
    label: 'SYNTHETIC LOAD-TEST TRAFFIC (generated users, no real users)',
    date: new Date().toISOString(),
    config: { BASE_URL, USERS, RATE, DURATION_S, CONNECT_BATCH, ACK_TIMEOUT_MS, DRAIN_MS },
    machine: {
      cpus: `${cpus().length} x ${cpus()[0]?.model}`,
      memoryGiB: +(totalmem() / 2 ** 30).toFixed(1),
      node: process.version,
    },
    connections: {
      attempted: users.length,
      connected: connected.length,
      failed: connectFailures,
      errors: Object.fromEntries(connectErrors),
      wallMs: Math.round(connectWallMs),
      timeToReadyMs: summary(connectMs),
      perInstance: spread,
      pairs: users.length / 2,
      crossInstancePairs, // these pairs' messages travel api -> Redis -> other api
      unexpectedDisconnects,
    },
    messages: {
      sent,
      sendWindowS: +sendWindowS.toFixed(1),
      offeredPerSecond: +(sent / sendWindowS).toFixed(1),
      delivered: deliveryMs.length,
      deliveredPerSecond: +(deliveryMs.length / sendWindowS).toFixed(1),
      ackOk,
      ackErrors,
      ackErrorCodes: Object.fromEntries(errorCodes),
      ackTimeouts,
      ackedButNotDelivered: dropped,
      noAckAtEnd: pendingNoAck,
      errorRatePercent: +((100 * failed) / Math.max(1, sent)).toFixed(3),
    },
    latencyMs: {
      delivery: summary(deliveryMs),
      ack: summary(ackMs),
    },
    generator: {
      eventLoopDelayMs: {
        p50: +(loop.percentile(50) / 1e6).toFixed(1),
        p99: +(loop.percentile(99) / 1e6).toFixed(1),
        max: +(loop.max / 1e6).toFixed(1),
      },
      cpuSeconds: +((cpu.user + cpu.system) / 1e6).toFixed(1),
    },
  };
  for (const key of ['delivery', 'ack'] as const) {
    const s = result.latencyMs[key];
    for (const k of ['p50', 'p95', 'p99', 'max'] as const) s[k] = +s[k].toFixed(1);
  }
  const t = result.connections.timeToReadyMs;
  for (const k of ['p50', 'p95', 'p99', 'max'] as const) t[k] = +t[k].toFixed(1);

  console.log(JSON.stringify(result, null, 2));

  for (const u of connected) u.socket!.close();
  await cleanup();
  await mongoose.disconnect();
}

await main();
