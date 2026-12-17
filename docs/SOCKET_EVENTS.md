# Socket.IO event reference

Real-time events between the browser and the API. The types live in
[`server/src/realtime/events.ts`](../server/src/realtime/events.ts) (and a copy in
[`client/src/realtime/events.ts`](../client/src/realtime/events.ts)), so the compiler checks every
event name and payload. Why Socket.IO: [ADR 0006](adr/0006-socketio-realtime.md). Delivery rules:
[ADR 0021](adr/0021-message-delivery-guarantees.md). Socket auth and presence:
[ADR 0029](adr/0029-socket-auth-and-presence.md). Call signaling:
[ADR 0030](adr/0030-call-signaling.md).

Sockets carry what **just happened**. Anything you might need after being offline (messages,
chat list, notifications, friend lists) can always be loaded again through [REST](API.md).

## Connecting

Socket.IO runs on the same port as the REST API, at the default path `/socket.io`.

```js
io(SOCKET_URL, { auth: (cb) => cb({ token: accessToken }) });
```

- `auth.token` is the same 15-minute access token used for REST. It goes in the handshake's
  `auth` field, not in the URL (URLs end up in logs) and not in a cookie.
- Passing `auth` as a callback makes every reconnect read the **current** token.
- `SOCKET_URL` is empty in development (Vite proxies `/socket.io`, including the WebSocket
  upgrade) and the API's origin in production, because the web host's rewrites cannot proxy
  WebSockets ([ADR 0029](adr/0029-socket-auth-and-presence.md)).
- The browser's origin must equal `CLIENT_ORIGIN`, the same CORS rule as REST.

**Connection refused** (`connect_error`, `err.message`):

| Message         | Meaning                       | What the client does           |
| --------------- | ----------------------------- | ------------------------------ |
| `AUTH_REQUIRED` | no token in `auth.token`      | refresh the session, reconnect |
| `TOKEN_INVALID` | expired, forged or wrong type | refresh the session, reconnect |

**Disconnected by the server** (`disconnect` with reason `io server disconnect`). Socket.IO does
not reconnect by itself after this; the client refreshes its token and connects again. It happens when:

- the access token expires and the client has not sent a newer one with `auth:refresh` (below),
- the user logs out everywhere, changes or resets their password, or deletes their account
  (all their sockets are closed at once).

**Keeping a socket open past 15 minutes** (`auth:refresh`, added in M6). Reconnecting with a
new token would drop an ongoing call, so the client refreshes its session about a minute before
the access token expires and hands the new token to the open socket. The server checks it the
same way as at connect time, and that it belongs to the same user, then moves the expiry timer.

**Rooms** (joined by the server; clients never choose rooms):

| Room        | Members                                | Used for                                 |
| ----------- | -------------------------------------- | ---------------------------------------- |
| `user:<id>` | every socket (tab, device) of one user | events for one person, across their tabs |
| `chat:<id>` | every socket of every member of a chat | messages, receipts, typing               |

A new socket joins its own `user:` room and one `chat:` room per chat it belongs to. Creating a
chat adds the members' open sockets to the new room; leaving a group removes them.
When the joins are done, the server sends `session:ready` to that socket.

**Several API instances** (M7, [ADR 0031](adr/0031-running-several-instances.md)). Rooms work
across instances through the Redis adapter: an event for `chat:<id>` reaches every member's
sockets, whichever instance holds them. Presence and the `RATE_LIMITED` counters are shared
through Redis too, so the limits below are per user across all instances, not per instance.

## Acknowledgements

Events marked **ack** take a callback as their last argument. The server always answers:

```ts
{ ok: true, ...result }
{ ok: false, error: { code: string, message: string } }
```

Error codes are the same as the REST API's (`CHAT_NOT_FOUND`, `NOT_FRIENDS`...), plus:

| Code                | When                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `VALIDATION_FAILED` | the payload does not match the schema (message = first problem)                                                       |
| `RATE_LIMITED`      | more than 30 `message:send` in 10 seconds from one user, or more than 200 `call:signal` in 10 seconds from one socket |
| `INTERNAL`          | unexpected error (details only in the server log)                                                                     |

Events without an ack that fail are dropped silently (and logged). Every payload is validated
with Zod before anything else happens. Socket messages larger than 64 KB are refused.

## Client → server

| Event               | Payload                                                  | Ack                                       | Notes                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | -------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `message:send`      | `{ chatId, clientMessageId: uuid, text: 1–2,000 chars }` | **required**: `{ ok, message }`           | Stored before the ack. Sending again with the same `clientMessageId` returns the stored message and creates nothing (safe retries). Errors: `CHAT_NOT_FOUND` (missing or not a member), `NOT_FRIENDS` (direct chat with someone no longer a friend), `CLIENT_ID_REUSED` (id used in another chat), `RATE_LIMITED`.                               |
| `message:delivered` | `{ chatId, seq ≥ 1 }`                                    | none                                      | "This device has received everything up to `seq`." Ignored unless it moves my position forward.                                                                                                                                                                                                                                                  |
| `message:read`      | `{ chatId, seq ≥ 1 }`                                    | optional: `{ ok }`                        | "I have read everything up to `seq`." Also counts as delivered. Same as `POST /api/chats/:id/read`.                                                                                                                                                                                                                                              |
| `typing`            | `{ chatId, typing: boolean }`                            | none                                      | Relayed to the chat's other sockets if this socket is in the chat's room; never stored.                                                                                                                                                                                                                                                          |
| `auth:refresh`      | `{ token }`                                              | optional: `{ ok, expiresAt }`             | Same rules as the handshake token, and it must be for the same user. Errors: `TOKEN_INVALID` (401), `WRONG_USER` (403). `expiresAt` is the new token's expiry (ISO date).                                                                                                                                                                        |
| `call:invite`       | `{ calleeId, kind: "audio" \| "video" }`                 | **required**: `{ ok, call }`              | Rings every tab of the callee. This tab becomes the caller's device for the call. Errors: `CANNOT_CALL_SELF`, `NOT_FRIENDS`, `ALREADY_IN_CALL` (you are on a live call), `BUSY` (they are), `UNAVAILABLE` (no socket of theirs is connected). `BUSY` and `UNAVAILABLE` still store the attempt and send the callee a `call_missed` notification. |
| `call:accept`       | `{ callId }`                                             | optional: `{ ok }`                        | Callee only. This tab becomes the callee's device; the caller's tab gets `call:accepted`, the callee's other tabs get `call:ended` with `answered_elsewhere`. Errors: `CALL_NOT_FOUND`, `CALL_NOT_RINGING` (already answered, declined, cancelled or timed out).                                                                                 |
| `call:decline`      | `{ callId }`                                             | optional: `{ ok }`                        | Callee only (`NOT_CALLEE` otherwise). Ignored if the call is no longer ringing.                                                                                                                                                                                                                                                                  |
| `call:hangup`       | `{ callId }`                                             | optional: `{ ok }`                        | Ringing: the caller cancelling makes it `missed`, the callee hanging up declines. Ongoing: either side ends it. Already over: does nothing.                                                                                                                                                                                                      |
| `call:signal`       | `{ callId, data: signal }`                               | none                                      | WebRTC setup data for the other device. Only accepted from one of the call's two sockets while it is `ongoing`, and only sent to the other one Anything else is dropped. Rate limited per socket.                                                                                                                                                |
| `presence:get`      | `{ userIds: id[] (≤ 200) }`                              | **required**: `{ ok, items: [presence] }` | Only your friends are answered; other ids are left out.                                                                                                                                                                                                                                                                                          |

Image messages are **not** sent over the socket: they go to `POST /api/chats/:id/messages` as
multipart (see [API.md](API.md#chats-apichats-)). The server then broadcasts `message:new`
exactly as for text.

## Server → client

| Event              | Payload                                             | Sent to                                         | When                                                                                                          |
| ------------------ | --------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `session:ready`    | none                                                | this socket only                                | the socket has joined its rooms: start the catch-up (also sent after the server recovers from a Redis outage) |
| `message:new`      | `message`                                           | `chat:<id>` (including the sender's other tabs) | a message was stored                                                                                          |
| `chat:new`         | `chat`                                              | `user:<id>` of every member                     | a direct chat or group was created with you in it                                                             |
| `chat:removed`     | `{ chatId }`                                        | `user:<you>`                                    | you left a group (on all your tabs)                                                                           |
| `chat:member_left` | `{ chatId, userId }`                                | `chat:<id>`                                     | someone else left a group you are in                                                                          |
| `receipt`          | `{ chatId, userId, lastDeliveredSeq, lastReadSeq }` | `chat:<id>`                                     | a member's delivered/read position moved forward (never for no change)                                        |
| `typing`           | `{ chatId, userId, typing }`                        | `chat:<id>` except the typing socket            | relayed from a member                                                                                         |
| `presence`         | `presence`                                          | `user:<friend>` for each friend                 | a user's first socket connected, or their last one disconnected                                               |
| `notification:new` | `notification`                                      | `user:<recipient>`                              | a notification was stored                                                                                     |
| `friends:changed`  | none                                                | `user:<id>` of both people                      | a request was sent, accepted, rejected or cancelled, or someone unfriended                                    |
| `call:incoming`    | `call`                                              | `user:<callee>` (every tab)                     | someone is calling you                                                                                        |
| `call:accepted`    | `{ callId }`                                        | the caller's calling socket only                | the callee answered: start WebRTC (send the offer)                                                            |
| `call:signal`      | `{ callId, data: signal }`                          | the other socket of the call only               | relayed offer, answer or ICE candidate                                                                        |
| `call:ended`       | `{ callId, status, reason }`                        | `user:<id>` of both people                      | the call stopped ringing or ended (see reasons below)                                                         |

**Shapes** (same as REST):

- `message`: `{ id, chatId, seq, sender: summary | null, clientMessageId, text, image: { thumb, feed, full } | null, createdAt }`.
  `sender` is `null` if the sender deleted their account.
- `chat`: `{ id, type: "direct" | "group", name, members: [{ user: summary, lastDeliveredSeq, lastReadSeq }], lastSeq, lastMessage: { seq, senderId, text, hasImage, createdAt } | null, lastMessageAt, createdAt }`.
  It is identical for every member; your unread count is `lastSeq − (your member).lastReadSeq`.
- `presence`: `{ userId, online, lastSeenAt: ISO date | null }`.
- `notification`: `{ id, type, actor: summary | null, postId, read, createdAt }`.
- `call`: `{ id, kind: "audio" | "video", status, direction: "outgoing" | "incoming", peer: summary | null, createdAt, answeredAt, endedAt }`.
  `status` is `ringing`, `ongoing`, `ended`, `missed`, `declined` or `busy`; `direction` and
  `peer` are from the point of view of whoever receives it.
- `signal`: `{ type: "offer" | "answer", sdp: string (≤ 20,000 chars) }` or
  `{ type: "candidate", candidate: { candidate (≤ 2,000 chars), sdpMid, sdpMLineIndex, usernameFragment } }`.
  The server checks only the shape and size and never reads the contents.

## Calls

The server is only the messenger (signaling); audio and video go directly between the two
browsers, or through a TURN relay when they can't reach each other
([ADR 0008](adr/0008-webrtc-p2p-video.md)). Every call is a document in MongoDB, and each step
is one atomic update that only succeeds from the expected status, so races (accept vs. cancel,
two tabs accepting) have exactly one winner ([ADR 0030](adr/0030-call-signaling.md)).
ICE server URLs and TURN credentials come from `GET /api/calls/ice-servers` ([API.md](API.md)).

```mermaid
sequenceDiagram
    participant A as Caller tab
    participant S as Server
    participant B as Callee tab
    A->>S: call:invite {calleeId, kind}
    S-->>A: ack {call}
    S->>B: call:incoming (all of B's tabs ring)
    B->>S: call:accept {callId}
    S->>A: call:accepted
    A->>S: call:signal offer
    S->>B: call:signal offer
    B->>S: call:signal answer
    S->>A: call:signal answer
    A-)B: call:signal candidate ... (both ways, as they are found)
    Note over A,B: media flows browser to browser (or via TURN)
    A->>S: call:hangup
    S->>A: call:ended {status: ended, reason: hangup}
    S->>B: call:ended {status: ended, reason: hangup}
```

`call:ended` reasons:

| `reason`             | Final `status`   | Meaning                                                |
| -------------------- | ---------------- | ------------------------------------------------------ |
| `declined`           | `declined`       | the callee declined                                    |
| `cancelled`          | `missed`         | the caller hung up while ringing (or their tab closed) |
| `timeout`            | `missed`         | nobody answered within 30 seconds                      |
| `hangup`             | `ended`          | someone hung up an ongoing call                        |
| `disconnected`       | `ended`/`missed` | one of the two sockets of the call disconnected        |
| `answered_elsewhere` | `ongoing`        | only to the callee's other tabs: stop ringing here     |

Rules worth knowing:

- A call belongs to two **sockets**, not just two users: the caller's calling tab and the tab
  that accepted. If either socket disconnects, the call ends. A reconnecting client treats its
  call as over.
- A missed call (cancelled, timed out, busy or offline) gives the callee a `call_missed`
  notification. A declined one does not: they chose not to answer.

## Ordering, duplicates and missed events

- Each chat numbers its messages with `seq` (1, 2, 3...). Display order is by `seq`, never by clock.
- `seq` can have **gaps** (a send that failed after taking a number). They are harmless: nothing
  waits for a missing number.
- The client keeps every message once, matched by `id` and by `clientMessageId`, so the ack and
  the broadcast of the same message show up once.
- A socket that was disconnected missed events. On every (re)connect the client resends anything
  still in its outbox, with the **same** `clientMessageId`.
- When the server sends `session:ready`, the client asks REST for
  `GET /api/chats/:id/messages?after=<highest seq it has>` for each cached chat, and refetches the
  chat list, notifications and friend lists.
- It waits for `session:ready`, not for `connect`. The server needs a database read to join the
  socket to its chat rooms. A message stored in that gap, after an early catch-up query but before
  the join, would be missed by both (fixed in M7, [ADR 0031](adr/0031-running-several-instances.md)).
- With several API instances, the server also sends `session:ready` to its open sockets when
  Redis comes back after an outage. Messages from other instances were stored but not delivered
  live meanwhile, and the catch-up fetches them.

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    Note over C,S: connection drops, messages 8 and 9 are sent meanwhile
    C->>S: connect (auth.token)
    S-->>C: connected
    C->>S: message:send (outbox item, same clientMessageId)
    Note over S: join user:<id> and chat:<id> rooms (database read)
    S-->>C: session:ready
    S-->>C: ack { ok, message }
    C->>S: GET /api/chats/:id/messages?after=7
    S-->>C: [8, 9, and the resent message]
```
