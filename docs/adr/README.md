# Architecture Decision Records

An ADR records one significant decision: the context, what was decided, the alternatives and
why each was rejected, and the consequences. They are numbered and never rewritten after the
fact; a changed decision gets a new ADR that supersedes the old one.

| #                                                | Decision                                                                                                  | Status                           |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | -------------------------------- |
| [0001](0001-record-architecture-decisions.md)    | Record decisions as ADRs                                                                                  | Accepted                         |
| [0002](0002-monorepo-npm-workspaces.md)          | One repo, npm workspaces                                                                                  | Accepted                         |
| [0003](0003-typescript.md)                       | TypeScript for server and client                                                                          | Accepted                         |
| [0004](0004-express-backend.md)                  | Express 5 for the REST API                                                                                | Accepted                         |
| [0005](0005-mongodb-mongoose.md)                 | MongoDB with Mongoose                                                                                     | Accepted                         |
| [0006](0006-socketio-realtime.md)                | Socket.IO for real-time                                                                                   | Accepted                         |
| [0007](0007-redis-adapter-scaling.md)            | Socket.IO Redis adapter for multiple instances                                                            | Accepted                         |
| [0008](0008-webrtc-p2p-video.md)                 | Peer-to-peer WebRTC with Socket.IO signaling                                                              | Accepted                         |
| [0009](0009-turn-provider.md)                    | TURN: Cloudflare Realtime TURN (prod), coturn (local)                                                     | Proposed (owner approval needed) |
| [0010](0010-jwt-auth.md)                         | JWT access tokens + rotating refresh tokens                                                               | Accepted                         |
| [0011](0011-token-storage.md)                    | Access token in memory, refresh token in an httpOnly cookie                                               | Accepted                         |
| [0012](0012-password-hashing.md)                 | argon2id for password hashing                                                                             | Accepted                         |
| [0013](0013-cloudinary-media.md)                 | Cloudinary for images, uploaded through the API                                                           | Accepted                         |
| [0014](0014-email-provider.md)                   | Pluggable email sender; Brevo free tier in prod                                                           | Proposed (owner approval needed) |
| [0015](0015-zod-validation.md)                   | Zod for validation                                                                                        | Accepted                         |
| [0016](0016-frontend-stack.md)                   | React + Vite + Redux Toolkit (RTK Query) + Tailwind                                                       | Accepted                         |
| [0017](0017-testing-strategy.md)                 | Vitest + Supertest + socket.io-client + Playwright, real DB                                               | Accepted                         |
| [0018](0018-load-testing.md)                     | Custom Node load generator for Socket.IO                                                                  | Accepted                         |
| [0019](0019-hosting.md)                          | Render (API), MongoDB Atlas, Upstash Redis, Vercel (web)                                                  | Proposed (owner approval needed) |
| [0020](0020-ci-cd.md)                            | GitHub Actions                                                                                            | Accepted                         |
| [0021](0021-message-delivery-guarantees.md)      | Persist-then-deliver, client IDs, per-chat sequence numbers                                               | Accepted                         |
| [0022](0022-cursor-pagination.md)                | Cursor-based pagination                                                                                   | Accepted                         |
| [0023](0023-refresh-reuse-grace-window.md)       | 10-second grace window for refresh-token reuse                                                            | Accepted                         |
| [0024](0024-one-time-email-codes.md)             | Six-digit email codes for verification and reset                                                          | Accepted                         |
| [0025](0025-friendships-as-arrays.md)            | Friend ids as arrays on both users; pending-only requests                                                 | Accepted                         |
| [0026](0026-feed-fan-out-on-read.md)             | Feed built on read; likes and comments as documents with counters                                         | Accepted                         |
| [0027](0027-story-expiry.md)                     | Story expiry: query filter, sweeper, delayed TTL index                                                    | Accepted                         |
| [0028](0028-client-session-and-cache-updates.md) | Client session: startup refresh, single-flight refresh, optimistic likes                                  | Accepted                         |
| [0029](0029-socket-auth-and-presence.md)         | Socket auth in the handshake, disconnect at expiry and on revoke, presence                                | Accepted                         |
| [0030](0030-call-signaling.md)                   | Call state in MongoDB with atomic transitions, signaling routed per socket, token refresh on open sockets | Accepted                         |
| [0031](0031-running-several-instances.md)        | Several instances: presence and rate limits in Redis, session:ready, Nginx balancing, Redis outages       | Accepted                         |

"Proposed (owner approval needed)" means the choice involves creating an account with an outside
provider; it is free at the time of writing, but the owner confirms before any account is made.
