# Deployment

How Huddle runs in production, and how to set it up from nothing. Everything here uses free
tiers, **checked on 2026-12-17**; free tiers change, so re-check the linked pages before signing up.

```mermaid
flowchart LR
  B[Browser] -- "pages + /api/* (rewrite)" --> V[Vercel<br/>static frontend]
  V -- "/api/* proxied" --> R[Render<br/>API + Socket.IO, Docker]
  B -- "WebSocket (VITE_SOCKET_URL)" --> R
  R --> M[(MongoDB Atlas)]
  R -. optional .-> U[(Upstash Redis)]
  R --> E[Brevo<br/>email]
  R --> C[Cloudinary<br/>images]
  R -- "short-lived TURN credentials" --> T[Cloudflare TURN]
  B <-. "call media (relay when needed)" .-> T
```

Hostel analogy: Vercel is the front gate that hands out the building map and forwards letters to
the office; Render is the office itself, which also runs the intercom (sockets). The intercom line
goes straight to the office, because the gate can't forward phone calls.

## Services and free tiers (checked 2026-12-17)

| Part             | Service                          | Free tier that matters                                                                                  | Source                                                                                     |
| ---------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| API + sockets    | Render free web service (Docker) | sleeps after 15 min without traffic, ~1 min to wake, 750 instance-hours/month                           | [render.com/docs/free](https://render.com/docs/free)                                       |
| Database         | MongoDB Atlas free cluster       | 512 MB, ~100 operations/s, one per project                                                              | [Atlas free limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/) |
| Redis (optional) | Upstash Redis free               | 256 MB, 500K commands/month                                                                             | [upstash.com/pricing/redis](https://upstash.com/pricing/redis)                             |
| Frontend         | Vercel Hobby                     | free, non-commercial use only                                                                           | [vercel.com/docs/plans/hobby](https://vercel.com/docs/plans/hobby)                         |
| Email            | Brevo free                       | 300 emails/day, Brevo branding in emails                                                                | [Brevo plans](https://help.brevo.com/hc/en-us/articles/208580669)                          |
| Images           | Cloudinary free                  | 25 credits/month (rolling 30 days)                                                                      | [Cloudinary plans](https://cloudinary.com/documentation/billing_and_plans)                 |
| TURN relay       | Cloudflare Realtime TURN         | first 1,000 GB/month free, **then $0.05/GB** (needs a payment method only if you go past it; see below) | [Cloudflare TURN pricing](https://developers.cloudflare.com/realtime/turn/)                |

Nothing here costs money at demo traffic. Cloudflare TURN is the only one with a price after the
free amount: 1,000 GB of relayed call video is far beyond a demo, but if Cloudflare asks for a card,
stop and decide first. Calls still work without TURN for most networks (STUN only).

## One-time setup

Do the steps in this order: each one produces a value a later step needs. Every value marked
**secret** goes only into a dashboard or GitHub secret, never into the repository or a chat.

### 1. MongoDB Atlas (database)

1. Create an account at mongodb.com/atlas, then a **free** cluster (M0). Provider AWS, region
   Singapore (`ap-southeast-1`) if offered, to be close to the API.
2. Database Access → add a user with a generated password, role "Read and write to any database".
3. Network Access → add `0.0.0.0/0` (anywhere). Render's free tier has no fixed outgoing IP, so
   the password is the protection; it is long and random.
4. Connect → Drivers → copy the `mongodb+srv://...` string, put the password in, and add the
   database name before the `?`: `...mongodb.net/huddle?retryWrites=true&w=majority`.
   This is **`MONGO_URL`** (secret).

Indexes are created by the app when it starts (Mongoose `autoIndex`), so there is nothing else to run.

### 2. Upstash Redis (optional)

Production runs one API instance, which works without Redis (ADR 0019). Add Redis to share rate
limits and presence the same way as the local multi-instance setup.

1. Create an account at upstash.com → Redis → create a database, region closest to Singapore, free plan.
2. Copy the `rediss://...` URL (with TLS). This is **`REDIS_URL`** (secret). Leave it empty to run without Redis.

### 3. Brevo (email)

1. Create an account at brevo.com (free plan).
2. Senders & IPs → add and verify the sender address the emails will come from. This is
   **`EMAIL_FROM`**.
3. SMTP & API → API keys → create a key. This is **`BREVO_API_KEY`** (secret).

### 4. Cloudinary (images)

1. Create an account at cloudinary.com (free plan).
2. The dashboard shows **`CLOUDINARY_CLOUD_NAME`**, **`CLOUDINARY_API_KEY`** and
   **`CLOUDINARY_API_SECRET`** (secret).

### 5. Cloudflare TURN (call relay)

1. Create an account at cloudflare.com (free).
2. Realtime → TURN Server → create a TURN key. Copy the **Key ID** (`CLOUDFLARE_TURN_KEY_ID`) and
   the **API token** (`CLOUDFLARE_TURN_API_TOKEN`, secret; shown once).
3. If it asks for a payment method, stop: that is a paid decision for the owner. Leave both empty
   and calls use STUN only.

### 6. Render (API)

1. Create an account at render.com and connect GitHub (give it access to the `huddle` repository only).
2. New → **Blueprint** → pick the repository. Render reads `render.yaml` and shows one service,
   `huddle-api`, on the free plan.
3. Fill in each value it asks for (the ones above). For **`CLIENT_ORIGIN`** use the address Vercel
   will give the frontend, e.g. `https://huddle.vercel.app`; if you don't know it yet, type a
   placeholder and fix it after step 7. `JWT_ACCESS_SECRET` and `CODE_HASH_SECRET` are generated by
   Render.
4. Create. The first build takes a few minutes. When it is live, note the service address, e.g.
   `https://huddle-api.onrender.com`, and check `https://<that address>/api/health/ready` answers
   `{"status":"ready",...}`.

From now on Render redeploys by itself after each commit on `main` whose checks pass.

### 7. Vercel (frontend)

1. Create an account at vercel.com (Hobby) and import the GitHub repository.
2. Root directory: `client`. Framework: Vite (detected).
3. Environment variable (Production): **`VITE_SOCKET_URL`** = the Render address from step 6.
4. Deploy once from the dashboard, then note the address (this is `CLIENT_ORIGIN`; update it on
   Render if it differs, which restarts the API).
5. `client/vercel.json` (in the repository) sends `/api/*` to the Render address and turns off
   Vercel's own Git deploys, so only CI deploys tested commits. It is committed once the Render
   address is known.

### 8. GitHub (continuous deployment)

Repository → Settings → Secrets and variables → Actions:

| Name                | Kind     | Where it comes from                                                          |
| ------------------- | -------- | ---------------------------------------------------------------------------- |
| `VERCEL_TOKEN`      | secret   | Vercel → Account settings → Tokens → create                                  |
| `VERCEL_ORG_ID`     | secret   | Vercel → team/account Settings → General → ID                                |
| `VERCEL_PROJECT_ID` | secret   | Vercel → project → Settings → General → Project ID                           |
| `PRODUCTION_URL`    | variable | the Vercel address, e.g. `https://huddle.vercel.app` (used for a smoke test) |

Until these exist, the `deploy-web` job skips itself and stays green.

## What happens on every push to `main`

```mermaid
sequenceDiagram
  participant Dev as git push (main)
  participant GH as GitHub Actions
  participant R as Render
  participant V as Vercel
  Dev->>GH: commit
  par
    GH->>GH: check (lint, format, types, tests, build)
  and
    GH->>GH: e2e (Playwright)
  end
  GH->>V: deploy-web (only if both passed): vercel build + deploy
  GH->>V: smoke test /api/health/ready (through the rewrite)
  R->>GH: are this commit's checks green?
  GH-->>R: yes
  R->>R: docker build, start, wait for /api/health/ready, switch traffic
```

A red commit deploys nothing. Render only moves traffic to the new version once its health check
passes, so a version that can't reach the database never replaces a working one.

## Environment variables (API)

All are validated at startup (`server/src/config/env.ts`); a missing or malformed one stops the API
with a clear message instead of failing later. See `server/.env.example` for every variable with
comments. Production-only rules: `EMAIL_PROVIDER=console` is refused, and Cloudinary must be set.

## Honest limits of this setup

- **One API instance.** The several-instance setup with Redis is demonstrated locally (M7,
  `deploy/`), not in production.
- **Cold starts:** the first visit after 15 quiet minutes waits up to about a minute (the app shows
  "Waking up the server…").
- **No numbers are measured on the free host.** Benchmarks in `bench/results/` were run locally and
  say on what machine.
- **Free-tier limits** (Atlas ~100 ops/s, Brevo 300 emails/day) are far below what the local load
  test handled; the hosted demo is a demo, not a capacity claim.
