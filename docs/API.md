# REST API reference

Base path: `/api`. Request and response bodies are JSON.

**Errors** always look like:

```json
{ "error": { "code": "SOME_CODE", "message": "Human-readable text" } }
```

Validation errors (`400 VALIDATION_FAILED`) add `details: [{ "path": "email", "message": "Invalid email" }]`.
Other common errors: `400 INVALID_JSON`, `413 PAYLOAD_TOO_LARGE` (body over 100 kB), `404 NOT_FOUND`,
`429 RATE_LIMITED`, `500 INTERNAL`.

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
(`Secure` in production). `user` is `{ id, name, username, email, emailVerified, createdAt }`.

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

Body `{ password }`. Deletes the user, their sessions and codes; clears the cookie. `204`;
`400 WRONG_PASSWORD`. (Later milestones extend the cleanup to posts, friendships, chats and media.)

## Planned

Users, friends and uploads (M2); posts, comments and stories (M3); chats and messages (M5); calls (M6).
