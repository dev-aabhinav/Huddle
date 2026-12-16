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

The endpoint count quoted in the README is generated from the router by a script (M7), not counted by hand.

## Health

| Method | Path                | Response                                                                                 |
| ------ | ------------------- | ---------------------------------------------------------------------------------------- |
| GET    | `/api/health`       | `200 { status: "ok", uptimeSeconds }`: liveness, no DB call                              |
| GET    | `/api/health/ready` | `200 { status: "ready", checks: { mongo: "up" } }` or `503 { status: "not_ready", ... }` |

## Auth (`/api/auth`)

Rate limits are per client IP per 15 minutes: **login-type** 10 (login, change-password, delete account),
**email-sending** 5 (signup, resend-verification, forgot-password), **code-checking** 10
(verify-email, reset-password), **other** 100. Exceeding one returns `429 RATE_LIMITED` with
`RateLimit` / `RateLimit-Policy` headers.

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
list, deletes friend requests to and from them, and deletes their avatar image; clears the cookie.
`204`; `400 WRONG_PASSWORD`. (Later milestones extend the cleanup to posts, chats and their media.)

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

## Planned

Posts, comments and stories (M3); chats and messages (M5); calls (M6).
