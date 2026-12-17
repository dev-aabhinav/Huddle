# 0029. Socket authentication, revocation and presence

- Status: Accepted
- Date: 2026-12-17

## Context

REST requests carry the access token on every call, so an expired or revoked session stops
working within 15 minutes ([ADR 0010](0010-jwt-auth.md)). A socket is different: it is
authenticated **once**, when it connects, and can then stay open for hours. Three questions follow:

1. How does the socket prove who it is, without putting the token somewhere it leaks?
2. What stops a socket from outliving its session (logout everywhere, password change, deleted account)?
3. Where is "who is online" kept, given that the API will run as several instances (M7)?

A fourth, practical one: the web app will be hosted on a static host whose rewrites proxy plain
HTTP but **not WebSocket upgrades** ([ADR 0019](0019-hosting.md)).

## Decision

- **Token in the handshake `auth` field.** The client passes `auth: (cb) => cb({ token })`; the
  server verifies it in `io.use()` with the same function as REST (signature, `HS256` only,
  issuer, audience, expiry). Failures refuse the connection with `AUTH_REQUIRED` or
  `TOKEN_INVALID`; the client refreshes its session and reconnects. The callback form means every
  reconnect reads the current token.
- **Disconnect at expiry.** At connect time the server sets a timer for the token's `exp`. When it
  fires, the socket is closed; the client must reconnect with a fresh access token, which needs a
  valid refresh token. A socket can therefore never outlive its token by more than the timer's
  precision.
- **Disconnect on revocation.** Logout-everywhere, password change, password reset and account
  deletion call `hub.disconnectUser(id)`, which closes every socket in `user:<id>` immediately.
- **Membership through rooms.** A socket joins `chat:<id>` only for chats its user belongs to.
  Typing is relayed only if the socket is in the room; everything stored (messages, receipts)
  re-checks membership in the database query itself.
- **Presence in memory, behind an interface.** `PresenceStore` counts open sockets per user
  (`connect` returns "came online", `disconnect` returns "went offline"). The first version is a
  `Map` in the API process. A socket is counted **before** any other setup work, so a quick
  "open new tab, close old tab" never shows the user offline. Presence is sent only to friends;
  going offline stores `lastSeenAt`.
- **Separate socket URL in production.** `VITE_SOCKET_URL` is empty in development (Vite proxies
  `/socket.io` with `ws: true`) and set to the API's own origin in production, where the browser
  connects to the API directly. CORS on the socket server allows only `CLIENT_ORIGIN`. REST stays
  same-origin through rewrites, so the refresh cookie keeps working.
- **Hub abstraction.** Services emit through a small `hub` (`toUsers`, `toChat`, `joinChat`,
  `leaveChat`, `disconnectUser`) instead of importing Socket.IO. It does nothing until the
  socket server is attached, so REST-only tests and scripts need no socket server.

## Alternatives considered

- **Token in the query string** (`?token=`). Rejected: URLs are written to access logs and proxies.
- **Cookie authentication for the socket.** Rejected: the refresh cookie is scoped to `/api/auth`
  on purpose ([ADR 0011](0011-token-storage.md)), and a cross-origin socket in production would
  need a cross-site cookie, which reopens CSRF questions.
- **Check the token on every event.** Rejected: the token in the handshake never changes during a
  connection, so re-checking it adds nothing; the expiry timer gives the same guarantee for free.
- **A database lookup per event** (is the session still valid?). Rejected: a query per typing
  event is wasteful; immediate disconnect on revocation covers the cases that matter.
- **Presence as a flag on the user document.** Rejected: two tabs make a yes/no flag wrong, a
  crash leaves users "online" forever, and every connect would be a write.
- **Redis presence now.** Deferred to M7, where the second instance arrives; the interface keeps
  the change to one file.
- **Same-origin WebSocket through the static host.** Not possible on the chosen host; a reverse
  proxy in front of both would be, but it is one more thing to run.

## Consequences

- Sockets reconnect every 15 minutes (a few milliseconds of handshake); events during the gap are
  recovered by catch-up ([ADR 0021](0021-message-delivery-guarantees.md)).
- With more than one API instance, in-memory presence and `disconnectUser` would only see local
  sockets. M7 moves presence to Redis and relies on the Redis adapter, so room broadcasts and
  `disconnectSockets()` reach every instance.
- Two origins in production means CORS must be right on both REST (credentials) and the socket.

## How I would explain this in an interview

"The socket authenticates once, in the handshake, with the same short-lived JWT as REST, and the
server closes it when that token expires, so a socket can't outlive its session; logging out
everywhere or changing the password closes all the user's sockets immediately. Rooms decide who
receives what, and anything stored re-checks membership in the query. Presence is a per-user count
of open sockets, so tabs don't flicker, behind an interface that moves to Redis when we scale out."

## Amendment (M6, 2026-12-17): refreshing the token on an open socket

Disconnecting at expiry would cut a call every 15 minutes. The client now refreshes its session
about 60 seconds before the access token expires and sends the new token with `auth:refresh`.
The server verifies it exactly like a handshake token, refuses a token for another user
(`WRONG_USER`), and moves the expiry timer. A socket still never outlives the last token it
proved; a client that stops refreshing is disconnected as before. Details in
[ADR 0030](0030-call-signaling.md).

## Amendment (M7, 2026-12-17): presence across instances

- **Presence storage.** With `REDIS_URL` set, presence moves to Redis behind the same interface:
  a hash per user (socket id → instance id) plus a heartbeat key per instance, so a crashed
  instance's sockets stop counting within about 15 s.
- **When a connection is ready.** Socket setup (count the connection, join rooms) ends with
  `session:ready`, the event clients wait for before their catch-up.
- **Details:** [ADR 0031](0031-running-several-instances.md).
