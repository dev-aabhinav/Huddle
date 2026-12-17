# Security

> Version 8 (M8): authentication and account security, profiles, privacy, uploads, posts, stories, the web app,
> chat, real-time events, notifications, 1:1 calls, running several API instances over Redis, and hosting.
> Finished in M9.

## Threat model (what we defend against)

| Threat                                                    | Defence                                                                                                                                                                                                                    |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database leak reveals passwords                           | argon2id hashes (memory-hard, salted) ([ADR 0012](adr/0012-password-hashing.md))                                                                                                                                           |
| Database leak reveals usable sessions                     | refresh tokens stored as SHA-256 hashes; codes as HMAC with a server secret                                                                                                                                                |
| Password guessing                                         | per-IP rate limit (10 login attempts / 15 min); argon2 makes each guess expensive offline                                                                                                                                  |
| Code guessing (6 digits)                                  | 10-minute expiry, 5 attempts per code (atomic counter), per-IP limit on code checks ([ADR 0024](adr/0024-one-time-email-codes.md))                                                                                         |
| Account enumeration                                       | identical responses for unknown email vs wrong password (login), for unknown vs known email (resend, forgot, verify); dummy argon2 verification for unknown emails so timing matches                                       |
| XSS stealing tokens                                       | access token in memory only; refresh token in an httpOnly cookie ([ADR 0011](adr/0011-token-storage.md))                                                                                                                   |
| CSRF on cookie endpoints                                  | `SameSite=Lax` cookie, `Path=/api/auth`, plus an `Origin` check on refresh/logout                                                                                                                                          |
| Stolen refresh token                                      | rotation on every use; replay after the 10 s grace window revokes the whole session family ([ADR 0010](adr/0010-jwt-auth.md), [ADR 0023](adr/0023-refresh-reuse-grace-window.md))                                          |
| Forged/altered JWT                                        | HS256 signature, algorithm pinned to `HS256` (blocks `alg: none`), issuer and audience checked; tested                                                                                                                     |
| Mass assignment (`"emailVerified": true` in a body)       | Zod schemas strip unknown keys; tested                                                                                                                                                                                     |
| NoSQL operator injection (`{ "email": { "$ne": null } }`) | Zod requires strings, so objects are rejected before any query; `strictQuery` on Mongoose                                                                                                                                  |
| Oversized bodies                                          | `express.json` limit 100 kB → 413                                                                                                                                                                                          |
| Leaking internals in errors                               | unknown errors return a generic 500; details only in server logs                                                                                                                                                           |
| Secrets in logs                                           | pino redacts `Authorization`, `Cookie` and `Set-Cookie` headers                                                                                                                                                            |
| Secrets in git                                            | `.env` git-ignored; only `.env.example` with placeholders; env validated at startup (secrets ≥ 32 chars, two different secrets)                                                                                            |
| Codes printed in production logs                          | startup refuses `EMAIL_PROVIDER=console` when `NODE_ENV=production`                                                                                                                                                        |
| Malicious upload (HTML/SVG/script renamed `.png`)         | type detected from the file's magic bytes, only JPEG/PNG/WebP accepted, SVG never accepted; Cloudinary re-checks `allowed_formats`; files never touch our disk                                                             |
| Huge or many uploads (memory/disk exhaustion)             | multer limits: 5 MB, one file, few fields/parts; 20 uploads per user per 15 min                                                                                                                                            |
| Regex injection / ReDoS through search                    | the query is escaped (`escapeRegex`) and anchored with `^`; length 1–30                                                                                                                                                    |
| Private profile details leaking                           | `friends`-only profiles omit bio, friend count and friend list for non-friends (fields left out, not nulled); tested                                                                                                       |
| Probing friend request ids                                | acting on someone else's request returns the same 404 as a missing one                                                                                                                                                     |
| Scraping / abuse by a logged-in user                      | per-user limit of 600 requests / 15 min on users and friends routes, keyed by user id                                                                                                                                      |
| Seeing posts or stories you shouldn't                     | one visibility rule per kind (posts: author, public, or friend; stories: author or friend), applied to every read, like, comment and view; hidden items answer 404                                                         |
| Inflating like counts                                     | unique `{post, user}` index; the counter only moves when a like is really new; tested with 5 parallel likes                                                                                                                |
| Deleting other people's posts, comments or stories        | ownership in the query filter (`{ _id, author: me }`); comment deletion allowed only to the comment's or the post's author; tested                                                                                         |
| Storage abuse through posts and stories                   | 4 images per post, 20 live stories per user, shared 20-per-15-min upload limit                                                                                                                                             |
| Missing security headers                                  | helmet                                                                                                                                                                                                                     |
| XSS through user text in the web app                      | React escapes all text it renders; the client never uses `dangerouslySetInnerHTML`; the only links built from data are image URLs the server makes from Cloudinary ids, opened with `rel="noreferrer"`                     |
| Token left behind on a shared computer                    | the access token is never written to `localStorage` or `sessionStorage`; logout clears it and resets the whole RTK Query cache, so the next user sees no cached data                                                       |
| Refresh-token races in the browser                        | one shared refresh at a time (single-flight), so parallel 401s never send an already-used refresh token ([ADR 0028](adr/0028-client-session-and-cache-updates.md)); tested                                                 |
| Unauthenticated sockets                                   | the access token is verified in the handshake (same checks as REST); no token or a bad one refuses the connection ([ADR 0029](adr/0029-socket-auth-and-presence.md)); tested                                               |
| A socket outliving its session                            | each socket is closed when its access token expires; logout-everywhere, password change/reset and account deletion close all of the user's sockets at once (expiry and log-out-everywhere tested)                          |
| Reading or writing chats you are not in                   | sockets join only their own chats' rooms; every stored action re-checks membership in the database query (also inside the `$inc` that numbers a message); non-members get the same 404 as a missing chat; tested           |
| Messaging strangers                                       | direct chats and groups only with friends; a direct chat stops accepting messages if the friendship ends                                                                                                                   |
| Spoofed typing or receipts for other chats                | typing is relayed only if the socket is in that chat's room; receipts are stored for the sender's own member entry only                                                                                                    |
| Message flooding                                          | 30 `message:send` per user per 10 s on the socket; image messages share the upload limit; socket frames over 64 KB are refused; text ≤ 2,000 chars                                                                         |
| Duplicate or replayed sends                               | unique `(sender, clientMessageId)` index: a resend returns the stored message, never a copy; an id reused in another chat is refused                                                                                       |
| Presence revealing who is online                          | online/offline and last-seen go only to friends; `presence:get` answers for friends only; tested                                                                                                                           |
| Notification spam (like/unlike repeatedly)                | one `post_liked` notification per person and post (partial unique index); nobody is notified about their own actions                                                                                                       |
| Malformed socket payloads                                 | every event payload is validated with Zod before use; errors are returned as codes, details only in the log                                                                                                                |
| Calling strangers / call spam                             | only friends can be called; one live call per person; invites are acknowledged events from an authenticated socket                                                                                                         |
| Injecting into someone else's call                        | a call is bound to two socket ids; `call:signal` is accepted only from one of them while the call is ongoing and is forwarded only to the other; anyone else gets nothing; tested ([ADR 0030](adr/0030-call-signaling.md)) |
| Answering, declining or ending other people's calls       | accept/decline only by the callee, hang-up only by a participant, all in the database filter; others get the same 404 as a missing call; tested                                                                            |
| Using the signaling relay to push data                    | `call:signal` payloads are schema-checked and size-capped (SDP ≤ 20,000 chars, candidate ≤ 2,000) and limited to 200 per socket per 10 s; tested                                                                           |
| Strangers using our TURN relay (bandwidth bill)           | TURN credentials only from `GET /api/calls/ice-servers` behind login; HMAC-signed with a server secret and expiring (default 1 h); response sent with `Cache-Control: no-store` ([ADR 0009](adr/0009-turn-provider.md))    |
| Eavesdropping on calls                                    | WebRTC media is always encrypted (DTLS-SRTP, built into the browser); a TURN relay forwards encrypted packets it cannot read                                                                                               |
| Leaking the Cloudflare TURN API token                     | the token stays in the API's environment; the API asks Cloudflare for short-lived credentials per request and returns only those; tested that the token is never in the response                                           |
| Secrets in the deploy setup                               | `render.yaml` holds no secrets (`sync: false` = typed into Render's dashboard; the two signing secrets are generated by Render); CI reads Vercel's token from GitHub secrets                                               |
| Deploying a broken or untested commit                     | Render deploys only after the commit's GitHub checks pass; the frontend deploy job needs both test jobs; Render only switches traffic once `/api/health/ready` answers 200                                                 |
| A refreshed token taking over another user's socket       | `auth:refresh` verifies the token like a handshake and refuses one for a different user (`WRONG_USER`); tested                                                                                                             |

## Known limitations (accepted trade-offs)

- **Access tokens live up to 15 minutes after logout, password change or account deletion.** They
  are verified without a database lookup (stateless). Routes that load the user reject deleted
  accounts (`USER_NOT_FOUND`). A denylist (Redis) could close the gap if needed.
- **Grace window:** a stolen refresh token replayed within 10 seconds of the real user's refresh
  is not detected by that replay ([ADR 0023](adr/0023-refresh-reuse-grace-window.md)).
- **Signup reveals whether an email has a verified account** (`409 EMAIL_TAKEN`). Hiding it would
  need "check your email" flows for every sign-up; accepted for usability, and rate-limited.
- **Rate limits are per IP.** Users behind one shared IP (campus NAT) share a budget; a
  distributed attacker with many IPs is slowed only by argon2 and the per-code attempt limit.
  Per-account lockout was rejected because it lets anyone lock a victim out. With `REDIS_URL` the
  counters are shared by all instances (M7). Without Redis they are per process, which is correct
  only for a single instance.
- **Rate limits fail open.** If Redis is unreachable, REST and socket limits allow requests
  instead of refusing everyone ([ADR 0031](adr/0031-running-several-instances.md)). During an outage
  login attempts are limited only by argon2's cost, and email codes only by their attempt counter,
  which is stored in MongoDB. A Redis outage shows as `redis: down` in readiness.
- **Unverified pending sign-ups can be overwritten** by signing up again with the same email (by
  design: the owner never verified it). They expire after 24 hours.

- **Search results show name, username and avatar of any verified user**, even friends-only ones,
  so people can find each other. Only bio, friend count and friend list are private.
- **Friendship writes are two updates without a transaction**; a crash in between leaves a
  one-sided friendship that a retry repairs ([ADR 0025](adr/0025-friendships-as-arrays.md)).
- **Avatar URLs are public** once known (Cloudinary delivery URLs need no login), like most social apps.

- **Counters can drift by one** if the server crashes between a like/comment write and the
  counter update (two writes, no transaction; [ADR 0026](adr/0026-feed-fan-out-on-read.md)).
- **If the story sweeper is down for over 6 hours**, the TTL index removes expired stories without
  deleting their images ([ADR 0027](adr/0027-story-expiry.md)).

- **A crashed instance's users look online for up to about 17 seconds** (15 s heartbeat expiry
  plus a 2 s cache), until other instances prune its presence entries
  ([ADR 0031](adr/0031-running-several-instances.md)).
- **During a Redis outage**, new socket connections fail (presence needs Redis) and
  cross-instance live delivery pauses. Messages are still stored, and clients catch up when Redis
  is back. Without `REDIS_URL`, presence is in process memory, which is correct only for a single
  instance.
- **Redis holds no secrets, but its contents are not encrypted by the app.** Presence (user id →
  socket ids), rate-limit counters and the pub/sub traffic between instances, which includes chat
  messages in transit, go through Redis. In production use a provider with TLS (`rediss://`) and a
  password, and never expose Redis to the internet. The local Compose stack publishes it on
  localhost only for development and load tests.
- **Messages are not end-to-end encrypted.** They are stored in MongoDB as plain text (encrypted
  at rest only by the database host) and readable by whoever runs the server, as in most chat apps
  that keep history on the server.
- **Calls reveal IP addresses to the other person.** Peer-to-peer media means each browser learns
  the other's IP addresses (ICE candidates), and the public STUN servers see the caller's IP. That
  is how WebRTC works; forcing every call through TURN (`iceTransportPolicy: 'relay'`) would hide
  them at the cost of relay bandwidth. Calls are only possible between friends.
- **The local coturn setup is for development only**: it allows loopback peers and has TLS off.
  It is behind a Compose profile and never used in production.
- **Ring timers and call-signal limits are per instance.** A crashed instance's calls are cleaned
  up by the liveness check ([ADR 0030](adr/0030-call-signaling.md)), not by its timers.
- **Client IPs behind two proxies (M8, to verify after the first deploy).** REST calls go
  browser → Vercel rewrite → Render's proxy → API; sockets go browser → Render's proxy → API.
  Express finds the client IP by counting `TRUST_PROXY_HOPS` entries from the right of
  `X-Forwarded-For`. With 1 (the default), REST requests may all show Vercel's address, so users
  routed through the same Vercel edge would share one per-IP login budget. With 2, the address
  Vercel saw is used, but anyone calling the public Render URL directly could put a fake address
  in the header and get a fresh budget per request. The real headers will be checked on the live
  deployment and the choice recorded here; argon2 and the per-code attempt counter limit guessing
  either way.
- **The free API host sleeps after 15 idle minutes.** The first request after that waits up to
  about a minute; the web app says so instead of looking broken.
- **Leaving a group keeps your old messages there** for the remaining members; deleting your
  account deletes them.

## Reporting

This is a portfolio project; please open a GitHub issue for security problems.
