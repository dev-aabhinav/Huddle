# Huddle

**A real-time social platform: profiles, friends, a feed, stories, 1:1 and group chat, and
peer-to-peer video calls.** Built with MongoDB, Express, React and Node.js (TypeScript), Socket.IO
and WebRTC.

> **Status: M7 (scaling) done.** In place so far:
>
> - account and session security;
> - profiles with privacy, avatars through Cloudinary, friends and user search;
> - a feed with images, likes and comments; 24-hour stories;
> - real-time 1:1 and group chat with receipts, typing and presence; live notifications;
> - 1:1 voice and video calls over WebRTC, with call history;
> - a React web app for all of it, with dark mode and a mobile layout;
> - running as several API instances over Redis, load-tested.
>
> CI covers all of it, including two-browser call tests, and every architecture decision is
> written down. Features are being built milestone by milestone; this
> README lists only what exists. Live demo link: not deployed yet.

[![CI](https://github.com/dev-aabhinav/huddle/actions/workflows/ci.yml/badge.svg)](https://github.com/dev-aabhinav/huddle/actions/workflows/ci.yml)

## Features

| Feature                                                                                                                                                                            | Status           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Accounts: sign-up with email code, login, refresh rotation with reuse detection, logout (one/all devices), password reset/change, delete account, rate limits                      | **done (M1)**    |
| Profiles with privacy, avatars (Cloudinary, resized per use), friend requests, suggestions, user search                                                                            | **done (M2)**    |
| Feed with images, likes, comments; 24-hour stories with viewers                                                                                                                    | **done (M3)**    |
| React + Redux Toolkit web app: sign-up/login, feed, composer, stories, profiles, friends, search, settings, dark mode                                                              | **done (M4)**    |
| Real-time chat over Socket.IO: 1:1 and groups, image messages, delivered/seen receipts, typing, presence, unread counts, offline outbox and reconnect catch-up; live notifications | **done (M5)**    |
| 1:1 video and voice calls over WebRTC: Socket.IO signaling, STUN/TURN with short-lived credentials, mute/camera controls, call history, missed-call notifications                  | **done (M6)**    |
| Several API instances behind Nginx: Socket.IO Redis adapter, shared presence and rate limits, survives a Redis outage; Docker images; Socket.IO load generator                     | **done (M7)**    |
| Live deployment: Render (API), Vercel (web), Atlas, Brevo, Cloudinary, Cloudflare TURN; deploys gated on CI                                                                        | in progress (M8) |

## Measured results

Every number here comes from a saved benchmark run in [`bench/results/`](bench/results/), with the
command, machine and raw output. Load-test traffic is synthetic (generated users); Huddle has no
real users.

| Metric                                                                                      | Result                                                                                                              |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| REST endpoints (generated from the router)                                                  | 57 ([list](bench/results/2026-12-17-endpoint-count.md))                                                             |
| Socket.IO chat throughput, 2 API instances, everything on one 4 vCPU machine, 0% errors     | 1,000 messages/s; delivery p50 / p95 / p99 = 40 / 484.2 / 819.7 ms ([run](bench/results/2026-12-17-socket-load.md)) |
| Concurrent WebSocket connections at 1,000 messages/s, 0% errors (same setup)                | 2,000 (p99 848.5 ms); 4,000 also had 0% errors but p99 2,248.6 ms ([run](bench/results/2026-12-17-socket-load.md))  |
| Chat send path: 9 → 6 database round trips                                                  | sustainable rate 500 → 1,000 messages/s on the same stack ([run](bench/results/2026-12-17-socket-load.md))          |
| Redis killed for 16 s under load                                                            | 0 restarts, 800 / 800 messages stored and acked (p99 14.1 ms) ([drill](bench/results/2026-12-17-redis-outage.md))   |
| WebRTC call setup, Accept → connected (median / p95), two browsers on one machine, loopback | direct 68 / 80 ms; through TURN 178 / 192 ms ([run](bench/results/2026-12-17-call-setup.md))                        |
| WebRTC call setup over a real network                                                       | not measured yet                                                                                                    |
| Image payload reduction from Cloudinary transforms                                          | not measured yet                                                                                                    |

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

To try a call, open the chat with your friend and press 📞 (voice) or 🎥 (video); the other window rings.
Two windows on one computer connect directly. To test the TURN relay locally, start coturn and
put its settings in `server/.env` (both lines are in `server/.env.example`):

```bash
docker compose --profile turn up -d turn
```

In development, emails are not sent: they are printed in the API's log (`EMAIL_PROVIDER=console`),
so the sign-up verification code appears in the `npm run dev:server` terminal.

### Checks (same as CI)

```bash
npm run lint && npm run format:check && npm run typecheck && npm test && npm run build
```

Server tests need the MongoDB and Redis containers from `docker compose` running (`npm run dev:deps`). Client tests fake the API with
Mock Service Worker and need nothing running.

Browser end-to-end tests (two real Chromium browsers calling each other; Playwright starts the API
and the web app itself, with a separate `huddle_e2e` database):

```bash
npm run e2e
```

### Several API instances (local)

Two API instances behind Nginx, with MongoDB and Redis, on http://localhost:8080. The load test
runs against this stack. Details are in [deploy/README.md](deploy/README.md).

```bash
docker compose -f deploy/docker-compose.scale.yml up -d --build --wait
```

```bash
USERS=500 RATE=1 DURATION=60 npx tsx bench/socket-load.mts
```

## Repository map

| Path                 | Contents                                                         |
| -------------------- | ---------------------------------------------------------------- |
| [`server/`](server/) | Express + Socket.IO API (TypeScript): `src/` code, `test/` tests |
| [`client/`](client/) | React + Vite frontend (TypeScript)                               |
| [`e2e/`](e2e/)       | Playwright end-to-end tests (two browsers)                       |
| [`bench/`](bench/)   | measurement scripts and raw results                              |
| [`deploy/`](deploy/) | deployment and scaling files                                     |
| [`docs/`](docs/)     | architecture, REST and socket references, ADRs, credits          |

## Licence

[MIT](LICENSE)
