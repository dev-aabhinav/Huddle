# Security

> Version 1 (M1): authentication and account security. Extended in later milestones (uploads,
> sockets, calls) and finished in M9.

## Threat model (what we defend against)

| Threat                                                    | Defence                                                                                                                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Database leak reveals passwords                           | argon2id hashes (memory-hard, salted) ([ADR 0012](adr/0012-password-hashing.md))                                                                                                     |
| Database leak reveals usable sessions                     | refresh tokens stored as SHA-256 hashes; codes as HMAC with a server secret                                                                                                          |
| Password guessing                                         | per-IP rate limit (10 login attempts / 15 min); argon2 makes each guess expensive offline                                                                                            |
| Code guessing (6 digits)                                  | 10-minute expiry, 5 attempts per code (atomic counter), per-IP limit on code checks ([ADR 0024](adr/0024-one-time-email-codes.md))                                                   |
| Account enumeration                                       | identical responses for unknown email vs wrong password (login), for unknown vs known email (resend, forgot, verify); dummy argon2 verification for unknown emails so timing matches |
| XSS stealing tokens                                       | access token in memory only; refresh token in an httpOnly cookie ([ADR 0011](adr/0011-token-storage.md))                                                                             |
| CSRF on cookie endpoints                                  | `SameSite=Lax` cookie, `Path=/api/auth`, plus an `Origin` check on refresh/logout                                                                                                    |
| Stolen refresh token                                      | rotation on every use; replay after the 10 s grace window revokes the whole session family ([ADR 0010](adr/0010-jwt-auth.md), [ADR 0023](adr/0023-refresh-reuse-grace-window.md))    |
| Forged/altered JWT                                        | HS256 signature, algorithm pinned to `HS256` (blocks `alg: none`), issuer and audience checked; tested                                                                               |
| Mass assignment (`"emailVerified": true` in a body)       | Zod schemas strip unknown keys; tested                                                                                                                                               |
| NoSQL operator injection (`{ "email": { "$ne": null } }`) | Zod requires strings, so objects are rejected before any query; `strictQuery` on Mongoose                                                                                            |
| Oversized bodies                                          | `express.json` limit 100 kB → 413                                                                                                                                                    |
| Leaking internals in errors                               | unknown errors return a generic 500; details only in server logs                                                                                                                     |
| Secrets in logs                                           | pino redacts `Authorization`, `Cookie` and `Set-Cookie` headers                                                                                                                      |
| Secrets in git                                            | `.env` git-ignored; only `.env.example` with placeholders; env validated at startup (secrets ≥ 32 chars, two different secrets)                                                      |
| Codes printed in production logs                          | startup refuses `EMAIL_PROVIDER=console` when `NODE_ENV=production`                                                                                                                  |
| Missing security headers                                  | helmet                                                                                                                                                                               |

## Known limitations (accepted trade-offs)

- **Access tokens live up to 15 minutes after logout, password change or account deletion.** They
  are verified without a database lookup (stateless). Routes that load the user reject deleted
  accounts (`USER_NOT_FOUND`). A denylist (Redis) could close the gap if needed.
- **Grace window:** a stolen refresh token replayed within 10 seconds of the real user's refresh
  is not detected by that replay ([ADR 0023](adr/0023-refresh-reuse-grace-window.md)).
- **Signup reveals whether an email has a verified account** (`409 EMAIL_TAKEN`). Hiding it would
  need "check your email" flows for every sign-up; accepted for usability, and rate-limited.
- **Rate limits are per IP and in memory.** Users behind one shared IP (campus NAT) share a budget;
  a distributed attacker with many IPs is slowed only by argon2 and the per-code attempt limit.
  Per-account lockout was rejected because it lets anyone lock a victim out. Limits move to Redis in M7
  so multiple instances share counts.
- **Unverified pending sign-ups can be overwritten** by signing up again with the same email (by
  design: the owner never verified it). They expire after 24 hours.

## Reporting

This is a portfolio project; please open a GitHub issue for security problems.
