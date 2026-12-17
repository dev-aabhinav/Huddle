# 0031. Running several instances: shared presence and limits, session:ready, Redis outages

- Status: Accepted
- Date: 2026-12-17

## Context

[ADR 0007](0007-redis-adapter-scaling.md) chose the Socket.IO Redis adapter, so a broadcast on one
instance reaches sockets on every instance. Running two instances for real (M7) showed that the
adapter is not the whole story:

- **Presence** was a per-process `Map`. A user with one tab on each instance would be counted
  twice, and would go "offline" when either tab closed.
- **Rate limits** were per process. With two instances behind a load balancer, "5 login attempts"
  became 10, and "30 messages per 10 s" became 60.
- **A crashed instance** never runs its disconnect handlers. With presence in Redis, its users
  would stay "online" forever.
- **Tests running at the same time** share one Redis. Their keys and pub/sub messages must not
  mix.
- **A race in reconnect catch-up**, present since M5 but only visible across instances. The client
  ran its catch-up on `connect`. The server joins a socket to its chat rooms a few milliseconds
  later, after a database read. A message stored after the catch-up query but before the join was
  missed by both.
- **The load balancer.** Plain `ip_hash` keeps Socket.IO's long-polling requests together, but
  sends every connection from one IP to the same instance. A load test from one machine would then
  test one instance.
- **Redis failing.** A drill (killing Redis during a load test) crashed both API instances.

## Decision

1. **Presence in Redis with instance heartbeats.**
   - Each user has a hash `<ns>:presence:<userId>` mapping socket id → instance id. Add and count
     run in one `MULTI`, so two instances adding a user's first two sockets at the same moment
     see "1" exactly once.
   - Each instance refreshes `<ns>:instance:<id>` every 5 s, with a 15 s expiry.
   - Before counting a user's sockets, entries owned by an instance whose key has expired are
     deleted. Liveness answers are cached for 2 s.
   - The same `PresenceStore` interface keeps the memory version for a single instance.
2. **Shared rate limits, failing open.**
   - REST limits use `rate-limit-redis` (keys `<ns>:rl:<name>:`) with `passOnStoreError`.
   - The socket message limit is a Redis counter per user (`SET NX PX` + `INCR` in one `MULTI`).
   - If Redis is unreachable, requests are allowed.
   - The call-signal limit stays in memory: it is per socket, and a socket lives on one instance.
3. **One namespace for all keys** (`huddle` by default; the adapter key is `<ns>:socket.io`). Each
   test file uses a unique one.
4. **`session:ready`.** The server emits it after the socket has joined its rooms, and the client
   starts catch-up on it, not on `connect`. Anything stored after that moment is delivered live;
   anything before it is returned by catch-up.
5. **Nginx balancing key.**
   - A request carrying a polling session id (`?transport=polling&sid=...`) hashes by client IP,
     so the requests of one polling session stay together.
   - A new WebSocket (`transport=websocket`, no `sid`) hashes by `$request_id`. A WebSocket is one
     TCP connection, so it needs no stickiness, and connections spread evenly.
6. **Surviving a Redis outage.**
   - The adapter gets the Redis client wrapped so that a failed `publish` is logged (at most once
     per 10 s) instead of becoming an unhandled rejection.
   - Commands fail at once while disconnected (`enableOfflineQueue: false`).
   - When the connection is ready again, each instance does three things: rewrites its heartbeat,
     re-lists its open sockets in presence, and sends them `session:ready`, so clients catch up on
     what other instances sent meanwhile.

## Alternatives considered

- **Presence keyed by user with a TTL that each socket refreshes.** Rejected: every open socket
  would write to Redis every few seconds, and "last tab closed" would still wait for a TTL. One
  heartbeat per instance costs the same whether it holds 10 sockets or 10,000.
- **Remove a dead instance's entries with a cleanup job.** Rejected: something has to notice the
  instance died, which needs the same heartbeat. Pruning when reading needs no extra process.
- **Rate limits that fail closed** (refuse when Redis is down). Rejected for this app: a Redis
  outage would lock everyone out, including from logging in. Abuse for the length of an outage is
  the smaller risk. Password hashing cost and email-code attempt counters are stored in MongoDB
  and stay in force. See SECURITY.md.
- **Sticky sessions only (`ip_hash`).** Rejected for the reason in the context: one machine, one
  instance. The two-key map keeps the stickiness polling needs and spreads the rest.
- **WebSocket-only transport (no long-polling, no stickiness).** Rejected: polling is the fallback
  for networks that block WebSockets, and it costs one `map` line in Nginx.
- **Catch-up delayed by a fixed amount after `connect`.** Rejected: a guess. The server knows
  exactly when the joins are done, so it says so.
- **Crash on Redis errors and let the platform restart the instance.** Rejected after measuring
  it. The restarted instance cannot start without Redis, so it loops, and every user loses their
  connection, including users chatting with someone on the same instance.

## Consequences

- Redis is required for more than one instance. Without `REDIS_URL` nothing changes for local
  development or a single production instance.
- **During a Redis outage:**
  - messages are still stored, acked and delivered on the same instance;
  - cross-instance live delivery pauses;
  - rate limits are not enforced;
  - new socket connections fail, because presence needs Redis;
  - readiness reports `redis: down`.
  - Measured: 0 restarts, 800 of 800 messages acked during a 16 s outage
    ([drill](../../bench/results/2026-12-17-redis-outage.md)).
- **Liveness timing:** a crashed instance's users look online for up to 15 s, plus the 2 s
  liveness cache.
- **Load test results:** 1,000 messages/s with 0 errors on one 4 vCPU machine running everything,
  synthetic traffic ([results](../../bench/results/2026-12-17-socket-load.md)). The limit was CPU:
  the API processes and MongoDB, not Redis.
- The client does slightly more work after a Redis outage: one catch-up per open tab.

## How I would explain this in an interview

"The Redis adapter fixes broadcasting, but everything else that lived in one process had to move
too.

- **Presence:** a hash per user of socket to instance, plus a heartbeat key per instance, so a
  crashed instance's users disappear within 15 seconds.
- **Rate limits:** shared counters in Redis. They fail open, because a Redis outage shouldn't lock
  everyone out.
- **The catch-up race:** running two instances exposed it. The client asked 'what did I miss?' on
  `connect`, a few milliseconds before the server had joined it to its rooms, so I added a
  `session:ready` event.
- **The Redis drill:** killing Redis during a load test crashed both instances, because the
  adapter publishes fire-and-forget. Now a failed publish is logged, each instance keeps serving
  its own users, and when Redis comes back it restores presence and tells clients to catch up."
