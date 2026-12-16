# 0006. Socket.IO for real-time features

- Status: Accepted
- Date: 2026-12-16

## Context

Chat, typing indicators, presence, read receipts, notifications and WebRTC call signaling all need
the server to push data to the browser the moment it happens, in both directions, with low latency.

## Decision

Use **Socket.IO 4** on the same HTTP server and port as the REST API.

What we use from it, and why it beats doing it ourselves:

- **Acknowledgements:** `socket.emit('message:send', payload, ack)` gives request/response
  semantics over the socket, which our delivery guarantees rely on (ADR 0021).
- **Rooms:** `io.to('chat:<id>').emit(...)` sends to every member of a chat; each user also joins
  `user:<id>`, so all of a user's tabs and devices receive their events.
- **Auto-reconnect with backoff** and a heartbeat that detects dead connections.
- **Middleware on connect:** the JWT is verified once at the handshake (`io.use`).
- **Redis adapter** for multiple server instances (ADR 0007).
- Falls back to HTTP long-polling where WebSockets are blocked (some corporate proxies).

## Alternatives considered

- **Plain WebSockets (`ws`).** Rejected: lighter and standard, but we would rebuild acks, rooms,
  reconnection, heartbeats and multi-instance fan-out by hand. That is a lot of subtle code to
  get right and to test. Trade-off accepted: Socket.IO has its own protocol on top of WebSocket,
  so clients must use the Socket.IO client library.
- **Server-Sent Events (SSE).** Rejected: server-to-client only. Typing indicators and signaling
  are client-to-server too, so we would need a second channel (REST) for the other direction.
- **HTTP polling.** Rejected: either high latency (poll every few seconds) or heavy load (poll
  constantly). Wasteful when nothing changes.

## Consequences

- Socket.IO connections are long-lived and stateful, so the host must support WebSockets (ADR 0019)
  and multiple instances need the Redis adapter plus sticky sessions for the polling fallback (ADR 0007).
- REST stays the source for "load data" (history, feed); sockets carry "something just happened".
  After a reconnect the client catches up through REST (ADR 0021).

## How I would explain this in an interview

"Socket.IO, because I needed acknowledgements, rooms, reconnection and multi-server fan-out, and
with raw WebSockets I'd have to build all four myself. SSE is one-way, and typing indicators and
call signaling go client to server. The cost is a custom protocol on top of WebSocket, so both
ends use the Socket.IO library."
