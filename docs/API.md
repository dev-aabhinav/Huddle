# REST API reference

Base path: `/api`. Request and response bodies are JSON.

**Errors** always look like:

```json
{ "error": { "code": "SOME_CODE", "message": "Human-readable text" } }
```

Validation errors (`400 VALIDATION_FAILED`) add `details: [{ "path": "email", "message": "Invalid email" }]`.
Other common errors: `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE` (body over 100 kB), `404 NOT_FOUND`,
`429 RATE_LIMITED`, `500 INTERNAL`.

**Pagination.** List endpoints that can grow take `?limit=` (1–50, default 20) and `?cursor=` and
return `{ items, nextCursor }`. Pass `nextCursor` back to get the next page; `null` means the end.
Cursors are opaque; a tampered one gives `400 INVALID_CURSOR` ([ADR 0022](adr/0022-cursor-pagination.md)).

**Authentication.** Protected routes (🔒) need `Authorization: Bearer <accessToken>`. Missing →
`401 AUTH_REQUIRED`; expired/invalid → `401 TOKEN_INVALID` (the client then calls `/api/auth/refresh`
and retries once). The refresh token is an httpOnly cookie `huddle_rt` (Path `/api/auth`); the
client never reads it.

**57 endpoints** (method + path). The count is generated from the Express router by
[`bench/endpoint-count.mts`](../bench/endpoint-count.mts), not counted by hand
([result](../bench/results/2026-12-17-endpoint-count.md)).

## Health

| Method | Path                | Response                                                                                                                                            |
| ------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/health`       | `200 { status: "ok", uptimeSeconds }`: liveness, no DB call                                                                                         |
| GET    | `/api/health/ready` | `200 { status: "ready", checks: { mongo: "up", redis: "up" } }` or `503 { status: "not_ready", ... }`. `redis` appears only when `REDIS_URL` is set |

## Auth (`/api/auth`)

Rate limits are per client IP per 15 minutes: **login-type** 10 (login, change-password, delete account),
**email-sending** 5 (signup, resend-verification, forgot-password), **code-checking** 10
(verify-email, reset-password), **other** 100. Exceeding one returns `429 RATE_LIMITED` with
`RateLimit` / `RateLimit-Policy` headers. With several API instances the counters are kept in Redis and
shared, so the limits are per IP across all instances. If Redis is unreachable, requests are allowed
(fail open, [ADR 0031](adr/0031-running-several-instances.md)).

Field rules: `email` trimmed and lowercased, valid email, ≤ 254 chars; `password` 8–128 chars;
`username` 3–20 of `a-z 0-9 _` (lowercased); `name` 1–50 chars; `code` exactly 6 digits.

A **session response** is `200 { accessToken, user }` plus `Set-Cookie: huddle_rt=...; HttpOnly; SameSite=Lax; Path=/api/auth`
(`Secure` in production). `user` is the **account** shape:
`{ id, name, username, email, emailVerified, bio, privacy, avatar, friendCount, createdAt }`, where
`avatar` is `{ small, large }` (image URLs) or `null`.

### `POST /api/auth/signup`

Body `{ name, username, email, password }`. Creates an unverified account and emails a 6-digit code
(valid 10 minutes). Signing up again with a still-unverified email replaces the pending account
and sends a new code. Unverified accounts are deleted after 24 hours.

| Status                  | When                              |
| ----------------------- | --------------------------------- |
| `201 { message }`       | account created, code sent        |
| `409 EMAIL_TAKEN`       | a verified account has this email |
| `409 USERNAME_TAKEN`    | another account has this username |
| `502 EMAIL_SEND_FAILED` | the email provider failed; retry  |

### `POST /api/auth/verify-email`

Body `{ email, code }`. On success marks the email verified and returns a **session response**.
`400 INVALID_CODE` for a wrong, expired, used or exhausted code (5 attempts), and also for unknown or
already-verified emails (identical response, so it cannot be used to discover accounts).

### `POST /api/auth/resend-verification`

Body `{ email }`. Always `202 { message }`; sends a new code only if a pending account exists.

### `POST /api/auth/login`

Body `{ email, password }`. **Session response** on success.

| Status                    | When                                                               |
| ------------------------- | ------------------------------------------------------------------ |
| `401 INVALID_CREDENTIALS` | unknown email **or** wrong password (same body and similar timing) |
| `403 EMAIL_NOT_VERIFIED`  | password correct, email not verified yet                           |

### `POST /api/auth/refresh`

No body; sends the `huddle_rt` cookie. Rotates the refresh token and returns a **session response**.

| Status                | When                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------- |
| `401 REFRESH_MISSING` | no cookie                                                                                |
| `401 REFRESH_INVALID` | unknown or revoked token                                                                 |
| `401 REFRESH_EXPIRED` | older than 7 days                                                                        |
| `401 REFRESH_REUSED`  | an already-used token replayed after the 10 s grace window: the whole session is revoked |
| `403 BAD_ORIGIN`      | `Origin` header present and not the frontend's origin                                    |

On any 401 the cookie is cleared.

### `POST /api/auth/logout`

Sends the cookie. Revokes that refresh token and clears the cookie. Always `204`. `403 BAD_ORIGIN` as above.

### `POST /api/auth/logout-all` 🔒

Revokes every refresh token of the user (all devices). `204`.

### `POST /api/auth/forgot-password`

Body `{ email }`. Always `202 { message }`; emails a reset code only to verified accounts.

### `POST /api/auth/reset-password`

Body `{ email, code, newPassword }`. Sets the new password and revokes **all** sessions. `204`;
`400 INVALID_CODE` as for verify-email. A verify-email code is never accepted here.

### `POST /api/auth/change-password` 🔒

Body `{ currentPassword, newPassword }`. Revokes all sessions, then returns a fresh **session
response** for this device. `400 WRONG_PASSWORD` if `currentPassword` is wrong (400, not 401, so the
client does not try to refresh).

### `GET /api/auth/me` 🔒

`200 { user }`. `401 USER_NOT_FOUND` if the account was deleted while the access token was still valid.

### `DELETE /api/auth/account` 🔒

Body `{ password }`. Deletes the user, their sessions and codes, removes them from every friend
list, deletes friend requests to and from them, deletes their posts (with all comments and likes
on them), their likes and comments on other posts (fixing those posts' counts), their stories, and
all their images; clears the cookie. `204`; `400 WRONG_PASSWORD`. (M5 extends this to chats.)

## Users (`/api/users`) 🔒

Every route needs login. Per-user limits: **600 requests / 15 min** across `/api/users` and
`/api/friends`, and **20 uploads / 15 min**.

A **user summary** is `{ id, name, username, avatar }`. Only verified accounts are visible; an
unknown or unverified username gives `404 USER_NOT_FOUND`.

### `GET /api/users/search?q=&limit=&cursor=`

`q` is 1–30 characters (trimmed, lowercased). Matches users whose username or any word of their
name **starts with** `q`. Excludes you. Sorted by username, paginated. `200 { items: [summary], nextCursor }`.

### `GET /api/users/:username`

`200 { user, relationship, requestId }`.

- `user` is a summary plus `createdAt` and `detailsVisible`. If `detailsVisible` is true it also
  has `bio` and `friendCount`. They are hidden (left out) when the profile's privacy is `friends`
  and you are not a friend.
- `relationship` is `self | friends | request_sent | request_received | none`; `requestId` is the
  pending request's id for `request_sent` / `request_received`, else `null`.

### `GET /api/users/:username/friends?limit=&cursor=`

That user's friends (summaries), sorted by username, paginated. `403 PROFILE_PRIVATE` if their
privacy is `friends` and you are not a friend.

### `PATCH /api/users/me`

Body: any of `{ name, username, bio, privacy }`, at least one. `bio` ≤ 160 chars (trimmed);
`privacy` is `public | friends`. Other fields are ignored. `200 { user }` (account shape).
`409 USERNAME_TAKEN`.

### `PUT /api/users/me/avatar`

`multipart/form-data` with one file field `avatar`: JPEG, PNG or WebP, ≤ 5 MB. The type is checked
from the file's first bytes, not its name or declared type. Replaces any previous avatar (the old
image is deleted). `200 { user }`.

Errors: `400 FILE_REQUIRED`, `415 UNSUPPORTED_IMAGE_TYPE`, `413 FILE_TOO_LARGE`,
`400 INVALID_UPLOAD` (wrong field name, more than one file), `503 MEDIA_NOT_CONFIGURED` (server has
no Cloudinary credentials), `429 RATE_LIMITED`.

### `GET /api/users/:username/posts?limit=&cursor=`

That user's posts, newest first, paginated (post shape below). `403 PROFILE_PRIVATE` if their
privacy is `friends` and you are not a friend.

### `DELETE /api/users/me/avatar`

Removes the avatar. `200 { user }` with `avatar: null`.

## Friends (`/api/friends`) 🔒

Ids in paths must be 24-character hex ids, otherwise `400 VALIDATION_FAILED`.

| Method | Path                               | Body           | Success                                                                   | Errors                                                                                                          |
| ------ | ---------------------------------- | -------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/friends?limit=&cursor=`      |                | `200 { items: [summary], nextCursor }`, sorted by username                |                                                                                                                 |
| GET    | `/api/friends/suggestions`         |                | `200 { items: [{ user, mutualCount }] }`, up to 10                        |                                                                                                                 |
| GET    | `/api/friends/requests/incoming`   |                | `200 { items: [{ id, user, createdAt }] }`, newest first                  |                                                                                                                 |
| GET    | `/api/friends/requests/outgoing`   |                | same shape                                                                |                                                                                                                 |
| POST   | `/api/friends/requests`            | `{ username }` | `201 { status: "pending", request }` or `200 { status: "friends", user }` | `400 CANNOT_FRIEND_SELF`, `404 USER_NOT_FOUND`, `409 ALREADY_FRIENDS`, `409 REQUEST_EXISTS`, `409 FRIEND_LIMIT` |
| POST   | `/api/friends/requests/:id/accept` |                | `200 { user }` (the new friend)                                           | `404 REQUEST_NOT_FOUND`, `409 FRIEND_LIMIT`                                                                     |
| POST   | `/api/friends/requests/:id/reject` |                | `204`                                                                     | `404 REQUEST_NOT_FOUND`                                                                                         |
| DELETE | `/api/friends/requests/:id`        |                | `204` (cancel a request you sent)                                         | `404 REQUEST_NOT_FOUND`                                                                                         |
| DELETE | `/api/friends/:userId`             |                | `204` (unfriend; also `204` if not friends)                               |                                                                                                                 |

Notes:

- Sending a request to someone who already sent you one makes you friends at once (`200 { status: "friends" }`).
- Only the recipient can accept or reject, and only the sender can cancel; anyone else gets
  `404 REQUEST_NOT_FOUND` (not 403, so request ids reveal nothing).
- Suggestions are friends of your friends ranked by mutual friends, then the newest users if
  there are not enough. They never include you, your friends, or people with a pending request.
- Users can have at most 1,000 friends ([ADR 0025](adr/0025-friendships-as-arrays.md)).

## Posts (`/api/posts`) 🔒

A **post** is `{ id, author: summary, text, images: [{ thumb, feed, full }], likeCount,
commentCount, likedByMe, createdAt }`. Each image entry holds three URLs of the same picture
(320 px square thumbnail, 1080 px wide, 2048 px wide).

**Who can see a post:** its author, anyone if the author's privacy is `public`, otherwise the
author's friends. A post you can't see answers `404 POST_NOT_FOUND`, as if it didn't exist.

Lists are newest first except comments (oldest first). The cursor encodes `(createdAt, id)`, so
posts created in the same millisecond are neither skipped nor repeated.

### `GET /api/posts/feed?limit=&cursor=`

Your posts and your friends' posts, newest first. `200 { items: [post], nextCursor }`.

### `POST /api/posts`

Either JSON `{ text }`, or `multipart/form-data` with a `text` field and up to **4** files in
`images` (JPEG, PNG, WebP or GIF, ≤ 5 MB each, checked by content). `text` ≤ 2,000 characters
(trimmed). Needs text or at least one image. Counts against the upload limit (20 / 15 min). `201 { post }`.

Errors: `400 POST_EMPTY`, `400 TOO_MANY_FILES`, `413 FILE_TOO_LARGE`, `415 UNSUPPORTED_IMAGE_TYPE`,
`502 UPLOAD_FAILED` (Cloudinary failed; images already uploaded for this post are deleted),
`503 MEDIA_NOT_CONFIGURED` (images sent but no Cloudinary).

### `GET /api/posts/:id`, `DELETE /api/posts/:id`

`200 { post }`. Delete: author only (others `404`); removes its comments, likes and images. `204`.

### `PUT /api/posts/:id/like`, `DELETE /api/posts/:id/like`

Like / unlike. Both idempotent: liking twice counts once. `200 { likeCount, likedByMe }`.

### Comments

| Method | Path                                     | Body       | Success                                              | Errors                                     |
| ------ | ---------------------------------------- | ---------- | ---------------------------------------------------- | ------------------------------------------ |
| GET    | `/api/posts/:id/comments?limit=&cursor=` |            | `200 { items: [comment], nextCursor }`, oldest first |                                            |
| POST   | `/api/posts/:id/comments`                | `{ text }` | `201 { comment }`                                    | `400` (empty, or > 500 chars)              |
| DELETE | `/api/posts/:id/comments/:commentId`     |            | `204`                                                | `403 NOT_ALLOWED`, `404 COMMENT_NOT_FOUND` |

A **comment** is `{ id, author: summary, text, createdAt }`. The comment's author or the post's
author may delete it.

## Stories (`/api/stories`) 🔒

Stories last **24 hours** and are visible to **friends only**, whatever the privacy setting
([ADR 0027](adr/0027-story-expiry.md)). An expired story disappears from every endpoint at once.

A **story** is `{ id, image, caption, createdAt, expiresAt, seen }`, plus `viewCount` on your own
stories only. `image` is one URL fitted inside 1080×1920.

| Method | Path                       | Body                                                     | Success                                                | Errors                                                                |
| ------ | -------------------------- | -------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| GET    | `/api/stories`             |                                                          | `200 { items: [{ user, stories: [story], allSeen }] }` |                                                                       |
| POST   | `/api/stories`             | multipart: file `image` (JPEG/PNG/WebP), `caption` ≤ 200 | `201 { story }`                                        | `400 FILE_REQUIRED`, `409 STORY_LIMIT` (20 live), `413`, `415`, `503` |
| POST   | `/api/stories/:id/view`    |                                                          | `204` (marks seen; idempotent)                         | `404 STORY_NOT_FOUND`                                                 |
| GET    | `/api/stories/:id/viewers` |                                                          | `200 { items: [summary] }` (author only)               | `404 STORY_NOT_FOUND`                                                 |
| DELETE | `/api/stories/:id`         |                                                          | `204` (author only; image deleted)                     | `404 STORY_NOT_FOUND`                                                 |

The tray (`GET /api/stories`) lists your own group first, then people with unseen stories, then
people whose stories you've all seen; within each, most recent first. Stories inside a group are
oldest first (the order they are played).

## Chats (`/api/chats`) 🔒

Real-time sending, typing, receipts and presence use Socket.IO ([SOCKET_EVENTS.md](SOCKET_EVENTS.md)).
REST covers loading, catch-up after a reconnect, creating chats and image messages.

A **chat** and a **message** have the shapes listed in [SOCKET_EVENTS.md](SOCKET_EVENTS.md#server--client).
A chat looks the same to every member; your unread count is `lastSeq − (your member).lastReadSeq`.
Chats you are not a member of answer `404 CHAT_NOT_FOUND`, the same as a missing chat.

| Method | Path                                            | Body                                                                                          | Success                                                                                        | Errors                                                                                                          |
| ------ | ----------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/chats?limit=&cursor=`                     |                                                                                               | `200 { items: [chat], nextCursor }`, most recent activity first                                |                                                                                                                 |
| POST   | `/api/chats/direct`                             | `{ username }`                                                                                | `201 { chat }` if created, `200 { chat }` if it already existed (one direct chat per pair)     | `400 CANNOT_CHAT_SELF`, `403 NOT_FRIENDS`, `404 USER_NOT_FOUND`                                                 |
| POST   | `/api/chats/group`                              | `{ name: 1–60, memberIds: [id] (1–49 friends) }`                                              | `201 { chat }` (you are added; at most 50 members)                                             | `400 NO_MEMBERS`, `403 NOT_FRIENDS`                                                                             |
| GET    | `/api/chats/:id`                                |                                                                                               | `200 { chat }`                                                                                 | `404 CHAT_NOT_FOUND`                                                                                            |
| GET    | `/api/chats/:id/messages?limit=&before=&after=` |                                                                                               | `200 { items: [message], nextCursor }` (see below)                                             | `400` (both `before` and `after`), `404 CHAT_NOT_FOUND`                                                         |
| POST   | `/api/chats/:id/messages`                       | multipart or JSON: `clientMessageId` (UUID), `text` ≤ 2,000, file `image` (JPEG/PNG/WebP/GIF) | `201 { message }`; `200 { message }` if this `clientMessageId` was already stored (idempotent) | `400 EMPTY_MESSAGE`, `400 CLIENT_ID_REUSED`, `403 NOT_FRIENDS`, `413`, `415`, `429`, `503 MEDIA_NOT_CONFIGURED` |
| POST   | `/api/chats/:id/read`                           | `{ seq }`                                                                                     | `204` (moves your read position forward; never back)                                           | `404 CHAT_NOT_FOUND`                                                                                            |
| POST   | `/api/chats/:id/leave`                          |                                                                                               | `204`; the last member out deletes the group, its messages and images                          | `400 CANNOT_LEAVE_DIRECT`, `404 CHAT_NOT_FOUND`                                                                 |

**Messages paging** (`limit` 1–100, default 30; cursors here are plain `seq` numbers, not opaque):

- no `before`/`after`: the newest messages, newest first. `nextCursor` is a `seq` to pass as `before`.
- `before=N`: older history, messages with `seq < N`, newest first.
- `after=N`: catch-up after a reconnect, messages with `seq > N`, **oldest first**, at most 100;
  `nextCursor` is the `after` value for the next batch, `null` when you are up to date.

Text-only messages are normally sent over the socket (`message:send`); this endpoint exists for
images (and works for text too). Uploads share the 20-per-15-minutes upload limit.

## Notifications (`/api/notifications`) 🔒

A **notification** is `{ id, type, actor: summary | null, postId, read, createdAt }`. Types:
`friend_request`, `friend_accepted`, `post_liked`, `post_commented`, `call_missed` (someone
called you and you didn't answer: they cancelled, it timed out, you were busy or offline). You are never notified about
your own actions, liking the same post twice creates one notification, and notifications are
deleted after 90 days. New ones also arrive live as `notification:new`.

| Method | Path                                | Success                                                   |
| ------ | ----------------------------------- | --------------------------------------------------------- |
| GET    | `/api/notifications?limit=&cursor=` | `200 { items: [notification], nextCursor }`, newest first |
| GET    | `/api/notifications/unread-count`   | `200 { count }`                                           |
| POST   | `/api/notifications/read`           | `204` (marks all as read)                                 |

## Calls (`/api/calls`) 🔒

Ringing, answering and the WebRTC setup go over Socket.IO
([SOCKET_EVENTS.md](SOCKET_EVENTS.md#calls)). REST has the history and the ICE servers.

A **call** is `{ id, kind: "audio" | "video", status, direction: "outgoing" | "incoming", peer: summary | null, createdAt, answeredAt, endedAt }`.
`status` is `ringing`, `ongoing`, `ended`, `missed`, `declined` or `busy`. `peer` is the other
person (`null` if they deleted their account). The call lasted `endedAt − answeredAt`.

| Method | Path                        | Success                                                          |
| ------ | --------------------------- | ---------------------------------------------------------------- |
| GET    | `/api/calls?limit=&cursor=` | `200 { items: [call], nextCursor }`, newest first, limit ≤ 50    |
| GET    | `/api/calls/ice-servers`    | `200 { iceServers, ttlSeconds }`, with `Cache-Control: no-store` |

`iceServers` goes straight into `new RTCPeerConnection({ iceServers })`:

```json
{
  "iceServers": [
    { "urls": ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] },
    {
      "urls": ["turn:turn.example.com:3478?transport=udp"],
      "username": "1797451200:6650f1c2a9b8e4d3c2b1a090",
      "credential": "base64 HMAC-SHA1 of the username"
    }
  ],
  "ttlSeconds": 3600
}
```

The TURN entry is there only when the server has `TURN_URLS` and `TURN_SECRET`. Its username is
`<expiry unix time>:<user id>` and the credential is `base64(HMAC-SHA1(TURN_SECRET, username))`,
which the TURN server can check with the same secret; the pair stops working at the expiry
time ([ADR 0009](adr/0009-turn-provider.md)). Fetch it right before each call.
