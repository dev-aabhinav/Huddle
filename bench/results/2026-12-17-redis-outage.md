# Redis outage drill: two API instances, 2026-12-17

**Synthetic load-test traffic only** (generated users, no real users). Same stack, machine and
script as [the load test](2026-12-17-socket-load.md): 20 users in 10 friend pairs, 1 message per
second each, through Nginx to `api1` + `api2`.

**The drill:** `docker kill huddle-scale-redis-1` while messages are flowing. Then, in the final
run, `docker start huddle-scale-redis-1`, which brings Redis back **empty** (the stack gives Redis
no volume).

## 1. Before the fix: both API instances crashed

Code at commit `6b29fe8`. Command: `USERS=20 RATE=1 DURATION=20 npx tsx bench/socket-load.mts`.
Redis was killed about 6 s in, and started again only after the run.

- All 20 connections dropped (`unexpectedDisconnects: 20`), and 72.25% of messages failed. Raw
  output: [`before-fix-crash.json`](2026-12-17-redis-outage/before-fix-crash.json).
- The API logs showed a `MaxRetriesPerRequestError` thrown as an **unhandled promise rejection**,
  which ends a Node.js process. Docker then kept restarting the instances, and they could not
  start without Redis.
- Cause: `@socket.io/redis-adapter` publishes every broadcast without handling the result (fire and
  forget), so with Redis gone each chat message left a rejected promise that nothing handled.

## 2. The fix

1. **Safe publish.** The adapter gets the Redis client wrapped so that a failed `publish` is logged
   (at most once per 10 s, with a count of the skipped ones) instead of left unhandled. The local
   part of each broadcast still runs. Covered by a test that cuts a running instance's Redis
   connection. Without the fix, Vitest reports the unhandled rejection.
2. **Fail fast while disconnected** (`enableOfflineQueue: false`). An intermediate run without this
   change had a delivery p95 of 6.2 s during the outage, because each message's rate-limit check
   waited for ioredis's reconnect attempts. Now commands fail at once and the limit fails open
   immediately.
3. **Recovery when Redis is back.** The instance writes its heartbeat, re-lists its open sockets in
   presence (Redis may have restarted empty), and sends `session:ready` to its own sockets. Their
   clients then run their normal catch-up and fetch the messages other instances sent meanwhile.
   Covered by the same test.

## 3. After the fix

Command: `USERS=20 RATE=1 DURATION=40 npx tsx bench/socket-load.mts`.

- Redis killed at 21:44:06 UTC, about 8 s into the run.
- Readiness during the outage, through Nginx: `{"status":"not_ready","checks":{"mongo":"up","redis":"down"}}`.
- Redis started again (empty) at 21:44:22 UTC, so the outage lasted about 16 s.

| Measure                                     | Value                                                    |
| ------------------------------------------- | -------------------------------------------------------- |
| API restarts / unexpected disconnects       | 0 / 0                                                    |
| Messages sent / acked (stored)              | 800 / 800, no error acks, no ack timeouts                |
| Ack latency p50 / p95 / p99 / max           | 7 / 10.2 / 14.1 / 20 ms                                  |
| Delivered live to the partner               | 664 (p50 6.9 ms, p99 14.4 ms)                            |
| Acked but not delivered live                | 136                                                      |
| Pairs split across the two instances        | 4 of 10                                                  |
| API log after Redis returned                | "Recovered after a Redis outage" on both (4 and 16 sockets) |

**What the 136 are.** 4 cross-instance pairs × 2 senders × about 16 s at 1 message per second is
about 128. So the messages missed live were the cross-instance ones sent during the outage, and
cross-instance delivery resumed once Redis was back. This is an estimate from the counts: the
script does not timestamp each loss.

**Were they lost?** No. Each was stored in MongoDB before its ack (persist-then-deliver, ADR 0021).
A real client fetches them in its catch-up after the `session:ready` that recovery sends; the
client's catch-up on `session:ready` is covered by the client tests. The load generator itself
does not run a catch-up, so it counts them as not delivered.

**Follow-up run right after** (`DURATION=10`): 200 sent, 200 delivered, 0 errors, 7 of 10 pairs
across instances, delivery p99 15 ms, and still 0 restarts.

Raw output: [`during-outage.json`](2026-12-17-redis-outage/during-outage.json) and
[`after-recovery.json`](2026-12-17-redis-outage/after-recovery.json).

## Still true during an outage

- **New connections fail.** Presence lives in Redis, and socket setup needs it. Clients retry with
  back-off and connect once Redis is back.
- **The readiness check reports `not_ready`.** A platform health check would stop routing new
  traffic to the instance; an existing WebSocket stays where it is.
- **Rate limits are not enforced** (fail open, ADR 0031).
