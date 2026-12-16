# 0023. A 10-second grace window for refresh-token reuse

- Status: Accepted
- Date: 2026-12-16

## Context

ADR 0010 rotates refresh tokens and treats reuse of an already-used token as theft: the whole
session family is revoked. But a legitimate user can present the same token twice within
milliseconds: two tabs opened at once both refresh on load with the same cookie, or a request is
retried after a network blip. Strict reuse detection would log that user out everywhere.

## Decision

If a token was used **less than 10 seconds ago** (`REFRESH_REUSE_GRACE_MS`), the server issues
another new token in the same family instead of revoking it. After 10 seconds, reuse revokes the
family (`REFRESH_REUSED`). Revoked tokens are always rejected, so once a family is revoked the
grace window does not bring it back. The "claim" of an unused token is an atomic
`updateOne({ _id, usedAt: null })`, so racing requests cannot both see it as unused and skip detection.

## Alternatives considered

- **No grace window (strict).** Rejected: logs out users who open two tabs, a common action.
- **Client-side single-flight refresh only.** Needed anyway inside one tab (M4), but tabs do not
  share JavaScript memory, so it cannot prevent the cross-tab race alone.
- **Return the _same_ new token to concurrent callers.** Rejected: requires storing the raw new
  token server-side (or encrypting it), which defeats storing only hashes.

## Consequences

- A thief who replays a stolen token within 10 seconds of the real user's refresh is not detected
  by that replay. They still need the token itself (httpOnly cookie), and their family will be
  revoked on the next replay outside the window. Accepted trade-off, documented in `docs/SECURITY.md`.
- Tested: `test/auth.refresh.test.ts` (parallel refresh succeeds; reuse after the window revokes).

## How I would explain this in an interview

"Refresh tokens rotate, and replaying an old one revokes the whole session because it suggests
theft. But two tabs refreshing at the same moment would trip that, so a token used in the last
10 seconds may rotate once more. It's the same trade-off Auth0 exposes as a 'reuse interval'."
