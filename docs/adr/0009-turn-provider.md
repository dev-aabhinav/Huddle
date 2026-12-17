# 0009. TURN: Cloudflare Realtime TURN in production, coturn locally

- Status: Proposed (owner approval needed before creating a Cloudflare account, M8)
- Date: 2026-12-16

## Context

STUN alone works for most home networks, but calls fail when both peers are behind symmetric NATs
or firewalls that block UDP. A TURN server relays the media in those cases. TURN costs bandwidth
(a 1:1 video call relays roughly 1–3 Mbit/s per direction), so providers charge per GB.

Pricing checked on 2026-12-16 (re-check before signing up):

- **Cloudflare Realtime TURN:** first 1,000 GB per month free, then $0.05/GB; free unlimited STUN
  at `stun.cloudflare.com`. Credentials are generated through an API call with a short TTL.
- **Metered.ca:** the pricing page lists a 500 MB/month free trial; paid plans from $99/month.
  Their separate "Open Relay" project advertises 20 GB/month free. Sources disagreed.
- **Self-hosted coturn:** free software, but needs a public server with UDP ports open; no free
  hosting tier that suits it was found (Render does not expose UDP).

## Decision

- **Production:** Cloudflare Realtime TURN. Our API calls Cloudflare's credential endpoint and
  returns short-lived ICE servers to logged-in users (`GET /api/calls/ice-servers`), so the TURN
  key never reaches the browser.
- **Local development and tests:** a **coturn** container in Docker Compose, so the relay path can
  be tested without any account.
- **STUN:** Cloudflare's free STUN server, plus Google's public STUN as a second option.

## Alternatives considered

- **STUN only.** Rejected: calls between users on strict networks (many mobile carriers and
  offices) would fail without any fallback.
- **Metered.ca.** Rejected: the free allowance is small and inconsistently documented; the paid jump is large.
- **Self-hosted coturn in production.** Rejected: needs a VM with a public IP and open UDP ports,
  which costs money and adds a server to keep patched.
- **Public "free TURN" lists.** Rejected: unknown operators relaying our users' traffic, no uptime guarantee.

## Consequences

- One more outside account (Cloudflare) and two secrets (`TURN_KEY_ID`, `TURN_KEY_API_TOKEN`).
- Beyond 1,000 GB/month it costs money; at demo scale that will not be reached, and usage can be
  checked in the Cloudflare dashboard. **The owner approves before the account is created.**
- If the credential endpoint is down, the API returns STUN-only ICE servers and the call still
  works on easy networks (documented in `docs/RUNBOOK.md`).

## How I would explain this in an interview

"STUN tells a browser its public address, which is enough for most NATs. When both sides are
behind symmetric NATs, TURN relays the media. I used Cloudflare's TURN because it has a large free
tier, and my API mints short-lived credentials so the key never ships to the browser. Locally I
run coturn in Docker to test the relay path."

## Amendment (M6, 2026-12-17)

- **Built so far:** local coturn (`docker compose --profile turn up -d turn`) and
  `GET /api/calls/ice-servers`. The API issues credentials with coturn's shared-secret ("TURN REST
  API") scheme: `username = "<expiry>:<userId>"`, `credential = base64(HMAC-SHA1(TURN_SECRET,
username))`. The secret stays on the servers; a leaked pair expires after `TURN_TTL_SECONDS`
  (default 1 hour). Without `TURN_URLS`/`TURN_SECRET` the endpoint returns STUN only.
- **Checked:** with `iceTransportPolicy: 'relay'` (browsers may only use TURN) the Playwright
  call tests pass through coturn, and fail with a wrong `TURN_SECRET`, so the relay really is in
  the path ([benchmark](../../bench/results/2026-12-17-call-setup.md)).
- **Still open:** Cloudflare's credentials come from an API call, not from a shared secret, so M8
  adds a second credential source next to the coturn one. Status stays **Proposed** until the
  owner approves creating the Cloudflare account.

## Amendment (M8, 2026-12-17)

- **Built:** `createIceServerProvider` (`server/src/services/iceServers.ts`) picks the credential
  source from the environment: coturn's shared secret (`TURN_URLS` + `TURN_SECRET`) locally, or
  Cloudflare (`CLOUDFLARE_TURN_KEY_ID` + `CLOUDFLARE_TURN_API_TOKEN`) in production. Startup
  refuses half a pair, or both setups at once.
- **Cloudflare flow:** for each `GET /api/calls/ice-servers` the API sends
  `POST https://rtc.live.cloudflare.com/v1/turn/keys/<key id>/credentials/generate-ice-servers`
  with the API token and `{ "ttl": TURN_TTL_SECONDS }`, validates the answer with Zod and returns
  it together with our STUN servers. The token never leaves the server.
- **Port 53 URLs are dropped.** Cloudflare also offers TURN on port 53 (the DNS port); browsers
  block or time out on it, so it only slows down connection setup.
- **If Cloudflare fails** (timeout after 5 s, 401, unexpected shape), the endpoint logs a warning
  and returns STUN only: most calls still connect, and the API never answers 500 for it.
- **Tested** with a fake `fetch` (request shape, filtering, fallbacks, token not echoed).
  Cloudflare's documentation site could not be reached from the build machine, so the request
  shape was taken from Cloudflare's published examples; it will be checked against the real API
  on the first deploy and recorded here.
- Status stays **Proposed** until the owner creates the Cloudflare account.
