# Runbook

What to do when something is wrong in production. Setup is in [DEPLOYMENT.md](DEPLOYMENT.md).

## First look

1. `https://<frontend>/api/health/ready`: through Vercel's rewrite to the API.
   - `200 {"status":"ready"}`: the API and its databases are fine; look at the browser console.
   - `503 {"status":"not_ready","checks":{"mongo":"down"}}`: see "MongoDB down" below.
   - Slow (up to a minute), then fine: the free API was asleep. Normal.
   - `404` or a Vercel error page: the rewrite in `client/vercel.json` points at the wrong address.
2. Render dashboard → `huddle-api` → Logs. Logs are JSON lines (pino), one per request plus
   warnings and errors; search for `"level":50` (error) or `"level":40` (warning).
3. Render → Events: the last deploys and whether their health check passed.
4. GitHub → Actions: did the last commit's `check`, `e2e` and `deploy-web` jobs pass?

## Common problems

| Symptom                                                       | Likely cause                                                                                   | Fix                                                                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| API won't start; log says `Invalid environment configuration` | a missing or malformed variable (the message names it)                                         | fix it in Render → Environment; Render restarts the service                                                          |
| `mongo: down` in readiness                                    | Atlas paused/unreachable, wrong password, IP access list changed                               | Atlas → cluster status; Network Access must allow `0.0.0.0/0`; re-copy `MONGO_URL`                                   |
| `redis: down` in readiness                                    | Upstash unreachable or monthly command limit reached                                           | Upstash console → usage; or remove `REDIS_URL` (one instance works without it)                                       |
| Login works but chat never connects                           | `VITE_SOCKET_URL` wrong or `CLIENT_ORIGIN` doesn't match the frontend address                  | browser console shows the socket URL / CORS error; fix the variable (Vercel needs a redeploy for `VITE_*` variables) |
| Users are logged out on every page load                       | the refresh cookie isn't set: `/api` isn't going through the same-origin rewrite               | `client/vercel.json` rewrite; never call the Render address for REST from the browser                                |
| No verification emails                                        | Brevo key revoked, sender not verified, or 300/day limit reached                               | log shows the Brevo error; Brevo dashboard → statistics                                                              |
| Image upload answers `503 MEDIA_NOT_CONFIGURED`               | Cloudinary variables missing                                                                   | set all three `CLOUDINARY_*`                                                                                         |
| Calls connect on Wi-Fi but not between some networks          | TURN not configured, or Cloudflare refused the key (log: `Cloudflare TURN credentials failed`) | check `CLOUDFLARE_TURN_*`; the API falls back to STUN only instead of failing                                        |
| Many users hit "too many login attempts" together             | everyone has the same IP in the API's eyes (`TRUST_PROXY_HOPS`)                                | see `docs/SECURITY.md` before changing it                                                                            |
| A deploy is stuck on "Deploy live" never appearing            | the new version fails its health check, so Render keeps the old one                            | read the new deploy's logs; fix and push                                                                             |

## Rolling back

- **API:** Render → `huddle-api` → Events → an earlier successful deploy → "Rollback". Then fix
  `main` (a revert commit), because the next green commit deploys again.
- **Frontend:** Vercel → project → Deployments → an earlier one → "Promote to production".
- **Database:** the free Atlas cluster has no backups. Schema changes are additive (new fields are
  optional), so rolling the code back does not need a data rollback.

## Rotating a secret

1. Create the new value at the provider (Brevo key, Cloudinary secret, Cloudflare token, Atlas
   password) or generate one:
   `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
2. Put it in Render → Environment (the API restarts with it), then revoke the old one.
3. `JWT_ACCESS_SECRET`: everyone's access token becomes invalid; clients refresh silently.
   `CODE_HASH_SECRET`: email codes already sent stop working; users ask for a new one.
