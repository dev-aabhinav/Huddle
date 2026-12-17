# 0019. Hosting: Render (API), MongoDB Atlas, Upstash Redis, Vercel (frontend)

- Status: Proposed (owner approval needed before creating accounts, M8)
- Date: 2026-12-16

## Context

The API holds long-lived WebSocket connections, so serverless functions (which end after each
request) cannot host it. Everything should run on free tiers; anything paid needs the owner's approval.
Checked 2026-12-16 (re-check before signing up):

- **Render free web service:** WebSockets supported; spins down after 15 minutes with no inbound
  traffic (WebSocket messages count as traffic since February 2026); cold start about a minute;
  750 free instance-hours/month.
- **Railway:** one-time $5 trial credit, then the Hobby plan is $5/month minimum.
- **Fly.io:** no permanent free allowance for new accounts was found.
- **MongoDB Atlas free cluster:** 512 MB storage, ~100 operations/second, one per project, no backups.
- **Upstash Redis free:** 256 MB, 500K commands/month, pub/sub over TCP supported.
- **Redis Cloud free:** 30 MB, 30 connections, deleted after 14 days without activity.
- **Vercel Hobby:** free static hosting with rewrites, for non-commercial use.

## Decision

| Part            | Host                                 | Why                                                   |
| --------------- | ------------------------------------ | ----------------------------------------------------- |
| API + Socket.IO | **Render** free web service (Docker) | free, supports WebSockets                             |
| Database        | **MongoDB Atlas** free cluster       | free, managed                                         |
| Redis           | **Upstash** free                     | larger free tier than Redis Cloud, no 14-day deletion |
| Frontend        | **Vercel** Hobby                     | static hosting + `/api` rewrite to Render (ADR 0011)  |
| TURN            | Cloudflare (ADR 0009)                |                                                       |

Production runs **one** API instance (free tier); the multi-instance setup is demonstrated locally
with Docker Compose (M7) and documented honestly as such.

## Alternatives considered

- **Railway / Fly.io.** Rejected: no lasting free tier; both would cost money every month.
- **Vercel / Netlify functions for the API.** Rejected: serverless functions cannot hold WebSocket connections.
- **A single VM (Oracle Cloud free tier, AWS EC2).** Rejected: everything (TLS, process manager,
  updates, firewall) becomes our job, and free VM tiers are unreliable to obtain.
- **Redis Cloud free.** Rejected: 30 MB and deletion after 14 idle days would break a demo that sits unused.

## Consequences

- **Cold starts:** the first visit after 15 idle minutes waits about a minute; the UI shows a
  "waking up the server" state. Benchmarks are run locally, not on the free host, and say so.
- Upstash's 500K commands/month covers a demo; the Redis adapter is only enabled when `REDIS_URL`
  is set, so production can run without it while it is a single instance.
- Free tiers change: `docs/DEPLOYMENT.md` records the date the setup was verified.

## How I would explain this in an interview

"The API needs long-lived WebSocket connections, so serverless was out. I used Render's free tier
for the API, Atlas for MongoDB, Upstash for Redis and Vercel for the static frontend. Production is
one instance because of free-tier limits, and I'm upfront about that: the two-instance Redis setup
is demonstrated in Docker Compose."

## Amendment (M8, 2026-12-17)

- Free tiers re-checked on 2026-12-17: unchanged from the list above. Cloudflare TURN: first
  1,000 GB/month free, then $0.05/GB. Brevo: 300 emails/day. Cloudinary: 25 credits/month.
- **Config as code:** `render.yaml` (Render Blueprint) describes the API service: Docker build
  from `server/Dockerfile`, free plan, Singapore region (closest to India), health check
  `/api/health/ready`, env var names. Secret values are typed into the dashboard.
- **Regions:** Render Singapore; pick the Atlas and Upstash regions closest to it (AWS
  ap-southeast-1 if offered on the free tier), since every request crosses from Render to them.
- **Two origins:** the frontend is on Vercel and the API on Render. REST goes through a same-origin
  `/api` rewrite on Vercel, so the refresh cookie stays first-party. Sockets connect straight to
  Render (`VITE_SOCKET_URL`), because a rewrite cannot carry a WebSocket; they authenticate with
  the access token, not the cookie, so no third-party cookie is needed. `CLIENT_ORIGIN` lets the
  Vercel origin through CORS.
- **Client IPs:** see the `TRUST_PROXY_HOPS` entry in `docs/SECURITY.md`.
