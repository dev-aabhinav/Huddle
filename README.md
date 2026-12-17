# Huddle

**A real-time social platform: profiles, friends, a feed, stories, 1:1 and group chat, and
peer-to-peer video calls.** Built with MongoDB, Express, React and Node.js (TypeScript), Socket.IO
and WebRTC.

> **Status: M6 (calls) done.** Account and session security, profiles with privacy, avatars
> through Cloudinary, friends and user search, a feed with images, likes and comments, 24-hour
> stories, real-time 1:1 and group chat with receipts, typing and presence, live notifications,
> 1:1 voice and video calls over WebRTC with call history, and a React web app for all of it
> (dark mode, mobile layout) are in place, with CI (including two-browser call tests) and all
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
| 1:1 video and voice calls over WebRTC: Socket.IO signaling, STUN/TURN with short-lived credentials, mute/camera controls, call history, missed-call notifications                  | **done (M6)** |
| Multi-instance Socket.IO with Redis, load tests                                                                                                                                    | planned (M7)  |
| Live deployment                                                                                                                                                                    | planned (M8)  |

## Measured results

Every number here will come from a saved benchmark run in [`bench/results/`](bench/results/).

| Metric                                                                                      | Result                                                                                       |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| REST endpoints (generated from the router)                                                  | not measured yet                                                                             |
| Socket.IO concurrent connections / p95 delivery latency                                     | not measured yet                                                                             |
| WebRTC call setup, Accept → connected (median / p95), two browsers on one machine, loopback | direct 68 / 80 ms; through TURN 178 / 192 ms ([run](bench/results/2026-12-17-call-setup.md)) |
| WebRTC call setup over a real network                                                       | not measured yet                                                                             |
| Image payload reduction from Cloudinary transforms                                          | not measured yet                                                                             |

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

Server tests need the MongoDB container from `docker compose` running. Client tests fake the API with
Mock Service Worker and need nothing running.

Browser end-to-end tests (two real Chromium browsers calling each other; Playwright starts the API
and the web app itself, with a separate `huddle_e2e` database):

```bash
npm run e2e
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
