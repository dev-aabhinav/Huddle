# 0010. JWT access tokens with rotating refresh tokens

- Status: Accepted
- Date: 2026-12-16

## Context

Both the REST API and the Socket.IO connection must know who the user is. The API may run as several
instances (ADR 0007). Users must be able to log out, and a stolen credential should stop working
quickly.

## Decision

- **Access token:** a short-lived (15 minutes) **JWT** signed with HS256 using `JWT_ACCESS_SECRET`,
  containing the user id. Sent as `Authorization: Bearer <token>` on REST and in the Socket.IO
  handshake `auth` field. Any instance can verify it without a database lookup.
- **Refresh token:** a long-lived (7 days), random, opaque token. Only its **SHA-256 hash** is stored
  in MongoDB (`refreshtokens` collection, TTL-indexed on expiry), so a database leak does not leak
  usable tokens.
- **Rotation with reuse detection:** every refresh issues a new refresh token and marks the old one
  used. If a used token is presented again, it was probably stolen, so the whole token family
  (that login session) is revoked.
- **Logout** revokes the current refresh token; **change/reset password and delete account** revoke
  all of the user's refresh tokens.
- Protected REST routes use an `requireAuth` middleware; protected sockets use `io.use` middleware.

## Alternatives considered

- **Server-side sessions (session id cookie + session store).** Rejected (narrowly): simple and
  instantly revocable, but every request needs a store lookup (Redis), and the socket connection and
  REST calls would both depend on the store. JWTs let every instance verify locally; the short
  15-minute lifetime limits the revocation gap.
- **Long-lived JWT only (no refresh).** Rejected: cannot be revoked; a stolen token works until it expires.
- **OAuth-only login (Google/GitHub).** Rejected: the brief requires email sign-up with OTP
  verification, and building our own auth is a learning goal. Could be added later.
- **Auth0 / Clerk.** Rejected: production-grade, but outsourcing auth removes the part this project
  needs to demonstrate, and adds a vendor dependency.

## Consequences

- An access token stays valid for up to 15 minutes after logout or password change. Accepted
  trade-off; documented in `docs/SECURITY.md`.
- The client must refresh transparently on 401 and before reconnecting the socket.
- Secrets `JWT_ACCESS_SECRET` (and the refresh token store) must be identical across instances.

## How I would explain this in an interview

"A 15-minute JWT access token that any server can verify without a database hit, plus a 7-day
opaque refresh token stored only as a hash. Refresh tokens rotate on every use, and if an old one
is replayed I revoke the whole session family, because that only happens when a token was stolen."
