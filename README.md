# Huddle

**A real-time social platform: profiles, friends, a feed, stories, 1:1 and group chat, and
peer-to-peer video calls.** Built with MongoDB, Express, React and Node.js (TypeScript), Socket.IO
and WebRTC.

> **Status: M5 (chat) done.** Account and session security, profiles with privacy, avatars
> through Cloudinary, friends and user search, a feed with images, likes and comments, 24-hour
> stories, real-time 1:1 and group chat with receipts, typing and presence, live notifications,
> and a React web app for all of it (dark mode, mobile layout) are in place, with CI and all
> architecture decisions. Features are being built milestone by milestone; this
> README lists only what exists. Live demo link: not deployed yet.

[![CI](https://github.com/dev-aabhinav/huddle/actions/workflows/ci.yml/badge.svg)](https://github.com/dev-aabhinav/huddle/actions/workflows/ci.yml)

## Features

| Feature                                                                                                                                                                            | Status        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Accounts: sign-up with email code, login, refresh rotation with reuse detection, logout (one/all devices), password reset/change, delete account, rate limits                      | **done (M1)** |
| Profiles with privacy, avatars (Cloudinary, resized per use), friend requests, suggestions, user search                                                                            | **done (M2)** |
| Feed with images, likes, comments; 24-hour stories with viewers                                                                                                                    | **done (M3)** |
| React + Redux Toolkit web app: sign-up/login, feed, composer, stories, profiles, friends, search, settings, dark mode                                                              | **done (M4)** |
| Real-time chat over Socket.IO: 1:1 and groups, image messages, delivered/seen receipts, typing, presence, unread counts, offline outbox and reconnect catch-up; live notifications | **done (M5)** |
| 1:1 video/audio calls over WebRTC                                                                                                                                                  | planned (M6)  |
| Multi-instance Socket.IO with Redis, load tests                                                                                                                                    | planned (M7)  |
| Live deployment                                                                                                                                                                    | planned (M8)  |

## Measured results

Every number here will come from a saved benchmark run in [`bench/results/`](bench/results/).

| Metric                                                  | Result           |
| ------------------------------------------------------- | ---------------- |
| REST endpoints (generated from the router)              | not measured yet |
| Socket.IO concurrent connections / p95 delivery latency | not measured yet |
| WebRTC call setup time (median / p95)                   | not measured yet |
| Image payload reduction from Cloudinary transforms      | not measured yet |

## Architecture

```mermaid
flowchart LR
    B[React + Redux Toolkit] -- "REST /api (JWT)" --> API[Express API]
    B <-- "Socket.IO (JWT handshake)" --> API
    API --> M[(MongoDB)]
    API <--> R[(Redis)]
    API --> C[Cloudinary]
    B <-. "WebRTC media, peer to peer" .-> P[Other browser]
```

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/API.md](docs/API.md), [docs/SOCKET_EVENTS.md](docs/SOCKET_EVENTS.md), [docs/SECURITY.md](docs/SECURITY.md). Every technology choice, with the
alternatives that were rejected: [docs/adr/](docs/adr/README.md).

## Quick start (local)

Requirements: Node.js 22+, Docker.

```bash
npm install
```

```bash
docker compose up -d --wait mongo redis
```

```bash
cp server/.env.example server/.env
```

```bash
npm run dev:server
```

In a second terminal:

```bash
npm run dev:client
```

Open http://localhost:5173 and sign up. Vite forwards `/api` requests and the `/socket.io`
WebSocket to the API on port 4000, so the browser sees one origin and the refresh cookie works.
To try chat, sign up a second account in a private window, send a friend request and accept it.

In development, emails are not sent: they are printed in the API's log (`EMAIL_PROVIDER=console`),
so the sign-up verification code appears in the `npm run dev:server` terminal.

### Checks (same as CI)

```bash
npm run lint && npm run format:check && npm run typecheck && npm test && npm run build
```

Server tests need the MongoDB container from `docker compose` running. Client tests fake the API with
Mock Service Worker and need nothing running.

## Repository map

| Path                 | Contents                                                         |
| -------------------- | ---------------------------------------------------------------- |
| [`server/`](server/) | Express + Socket.IO API (TypeScript): `src/` code, `test/` tests |
| [`client/`](client/) | React + Vite frontend (TypeScript)                               |
| [`bench/`](bench/)   | measurement scripts and raw results                              |
| [`deploy/`](deploy/) | deployment and scaling files                                     |
| [`docs/`](docs/)     | architecture, REST and socket references, ADRs, credits          |

## Licence

[MIT](LICENSE)
