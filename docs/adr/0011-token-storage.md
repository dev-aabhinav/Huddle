# 0011. Access token in memory, refresh token in an httpOnly cookie, API kept same-origin

- Status: Accepted
- Date: 2026-12-16

## Context

Where the browser keeps tokens decides which attacks can steal them:

- **XSS** (an attacker's script runs on our page) can read anything JavaScript can read:
  `localStorage`, `sessionStorage`, JS variables.
- **CSRF** (another site makes the browser send a request to our API) works with anything the
  browser attaches automatically: cookies.

Hosting adds a constraint: the frontend (Vercel) and API (Render) are on different domains. A cookie
set by the API domain is then a **third-party cookie** from the page's point of view, which Safari
blocks by default and other browsers may restrict.

## Decision

1. **Access token: in memory only** (a JavaScript variable / Redux state), never in `localStorage`.
   It is lost on page reload, which is fine: the app silently calls `/api/auth/refresh` on load.
2. **Refresh token: an `httpOnly`, `Secure`, `SameSite=Lax` cookie** with `Path=/api/auth`, so
   JavaScript cannot read it and it is only sent to the auth endpoints.
3. **Same-origin API:** the browser always calls `/api/...` on the frontend's own origin. In
   development the Vite proxy forwards it to the API; in production a **Vercel rewrite** forwards
   it to Render. The refresh cookie is therefore first-party, and `SameSite=Lax` blocks it on
   cross-site POSTs (CSRF protection).
4. **Socket.IO connects directly** to the API host (Vercel rewrites do not proxy WebSockets). That
   is fine because the socket authenticates with the in-memory access token in the handshake
   `auth` payload, not with a cookie.
5. Refresh and logout also check the `Origin` header against `CLIENT_ORIGIN` as a second CSRF defence.

## Alternatives considered

- **Both tokens in `localStorage`.** Rejected: one XSS bug leaks a long-lived refresh token, and
  the attacker can keep minting access tokens from anywhere.
- **Both tokens in httpOnly cookies.** Rejected: protects against XSS reading tokens, but then every
  API call is cookie-authenticated, which needs CSRF tokens on every state-changing request, and
  the cross-domain Socket.IO connection cannot rely on the cookie.
- **Refresh cookie sent cross-site (`SameSite=None`) directly to the Render domain.** Rejected:
  blocked by Safari's third-party cookie protection, which would log Safari users out on every
  reload; also weaker CSRF protection.
- **Custom domain for both (app.example.com and api.example.com).** Would make cookies same-site
  without the rewrite, but needs a paid domain. Can be adopted later without code changes.

## Consequences

- XSS can still use the access token while the page is open (no storage choice prevents that).
  The 15-minute lifetime, a strict Content-Security-Policy and React's output escaping limit the damage.
- Each page load costs one refresh call before the app can render authenticated data.
- The Vercel rewrite adds one network hop to REST calls (measured in M8, not estimated).

## How I would explain this in an interview

"The access token lives only in memory, so it isn't sitting in localStorage for an XSS script, and
the refresh token is an httpOnly SameSite cookie scoped to the auth routes. To keep that cookie
first-party despite Vercel and Render being different domains, the frontend proxies /api through a
Vercel rewrite; the socket connects directly because it authenticates with the access token, not
the cookie."
