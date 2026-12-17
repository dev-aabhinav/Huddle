# 0007. Socket.IO Redis adapter for multiple server instances

- Status: Accepted
- Date: 2026-12-16

## Context

With one API instance, `io.to('user:B').emit(...)` reaches user B because B's socket is in that
process's memory. With two instances behind a load balancer, user A may be on instance 1 and user B
on instance 2; instance 1 has no idea B exists, so the message is lost.

## Decision

Use the official **`@socket.io/redis-adapter`**. Every instance publishes each room broadcast to
Redis pub/sub, and every instance subscribes, so each one delivers to the sockets it holds.

- The adapter is enabled when `REDIS_URL` is set; without it the server runs single-instance with
  the default in-memory adapter (simple local development).
- The load balancer (Nginx in Docker Compose, M7) uses **sticky sessions** (`ip_hash`), because
  Socket.IO's long-polling fallback sends several HTTP requests that must hit the same instance.
- Presence ("is user X online on any instance?") is stored in Redis too, not in process memory.

## Alternatives considered

- **Sticky sessions only, no adapter.** Rejected: stickiness keeps one _user_ on one instance, but
  a chat between two users on _different_ instances still breaks. It solves the polling problem,
  not the fan-out problem.
- **A message broker (Kafka, RabbitMQ, NATS).** Rejected: durable queues and replay are more than
  we need for broadcasting to live sockets (durability is MongoDB's job here, ADR 0021), and they
  are heavier to run and host for free. Worth it at much larger scale (see `docs/SYSTEM_DESIGN.md`).
- **Redis Streams adapter.** Rejected for now: it adds replay of missed events across brief
  disconnections, but our REST catch-up already covers missed messages.
- **MongoDB change streams as the bus.** Rejected: adds load and latency on the primary database
  and needs a replica set; Redis pub/sub is built for exactly this.

## Consequences

- Redis becomes a dependency for multi-instance mode; if Redis is down, cross-instance delivery
  stops (same-instance delivery still works). Messages are still saved in MongoDB, so clients
  recover them on reconnect. Documented in `docs/RUNBOOK.md`.
- Every broadcast costs a Redis PUBLISH, which counts against a hosted Redis free tier.

## How I would explain this in an interview

"Each Socket.IO server only knows its own sockets, so with two instances a message can land on the
wrong one. The Redis adapter makes every instance publish broadcasts to Redis pub/sub and deliver
to its local sockets. Sticky sessions are still needed, but only for the polling fallback. They
don't solve cross-instance delivery on their own."

## Amendment (M7, 2026-12-17)

Building and testing it changed three points above. Details are in
[ADR 0031](0031-running-several-instances.md).

- **Not `ip_hash`.** Nginx hashes long-polling requests by client IP: one polling session must
  stay on one instance. It spreads new WebSocket connections per connection. Plain `ip_hash` would
  send every connection from one machine (and so the whole load test) to the same instance.
- **"Same-instance delivery still works" was not true at first.** Killing Redis under load crashed
  both instances, because the adapter publishes broadcasts fire-and-forget: each failed publish
  was an unhandled promise rejection. The adapter now gets a client whose failed publishes are
  logged and swallowed. With that, same-instance delivery does keep working, which was measured
  ([drill](../../bench/results/2026-12-17-redis-outage.md)).
- **There is no `docs/RUNBOOK.md` yet.** It comes with deployment (M8). Until then the outage
  behaviour is described in ADR 0031 and ARCHITECTURE.md section 8.
