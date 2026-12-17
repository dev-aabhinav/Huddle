# 0028. Client session: startup refresh, single-flight token refresh, optimistic cache updates

- Status: Accepted
- Date: 2026-12-17

## Context

[ADR 0011](0011-token-storage.md) keeps the access token in memory and the refresh token in an
httpOnly cookie. That leaves three questions for the React app:

1. After a page reload the memory is empty. How does the app know whether the user is logged in?
2. The access token lasts 15 minutes. When it expires, several requests can fail with 401 at the
   same moment (the feed page loads the feed, stories, friend requests and suggestions together).
   Each refresh **rotates** the refresh token, and presenting an old one later than 10 seconds
   revokes the whole family ([ADR 0023](0023-refresh-reuse-grace-window.md)). Uncoordinated
   refreshes would race each other.
3. Liking a post should feel instant, and the same post can be on screen in several cached lists
   (the feed, a profile's posts, the single-post page).

## Decision

- **Startup refresh.** On load, `SessionBootstrap` calls `POST /api/auth/refresh` once. Success
  stores the new access token and user (`status: 'authenticated'`); a 401 means
  `status: 'anonymous'`. Until it answers the status is `'checking'` and protected pages show a
  spinner instead of redirecting, so a logged-in user is not bounced to `/login` on every reload.
- **Single-flight refresh.** All RTK Query requests go through `baseQueryWithReauth`. On a 401 it
  calls `refreshSession()`, which keeps one module-level promise: the first caller starts the
  refresh, every caller that arrives while it is running awaits the same promise, and then each
  retries its own request once. A failed refresh logs the user out. Auth endpoints that take
  credentials (login, sign-up, refresh itself...) are excluded, so a wrong password is never
  "retried".
- **Optimistic likes.** `setLike` patches every cached copy of the post before the request is sent
  (`updateQueryData` on the feed, on every cached profile-posts list found with
  `selectCachedArgsForQuery`, and on the single-post cache), keeps the undo functions, and either
  replaces the guess with the server's `{likeCount, likedByMe}` or undoes it on failure.
- Other writes (posts, comments, friend actions, profile edits) are **not** optimistic: they
  invalidate cache tags and RTK Query refetches the affected lists.

## Alternatives considered

- **Refresh on a timer before expiry.** Rejected as the only mechanism: timers stop in background
  tabs and laptops sleep, so a 401 handler is needed anyway. One mechanism is simpler to reason
  about.
- **Store the access token in `localStorage` to survive reloads.** Rejected in ADR 0011: any XSS
  could read it. The startup refresh costs one request per page load.
- **Let every failed request refresh on its own.** Rejected: with rotation, the second refresh
  presents a token the first one just used. Inside 10 seconds it would still work (grace window),
  but it wastes rotations and depends on timing; the mutex makes it one call by design.
- **Optimistic updates everywhere.** Rejected for now: creating a post depends on server work
  (image uploads, ids, Cloudinary URLs), and failures are more likely there; a short spinner is more
  honest than a fake post that might vanish.
- **Refetch after a like instead of patching.** Rejected: a like is the most frequent action and
  refetching a whole feed page for one counter is wasteful and visibly slow.

## Consequences

- The first render of a reload waits for one round trip before showing protected pages.
- Anonymous visitors see one expected 401 from `/api/auth/refresh` in the browser console.
- The like mutation must know every query that can hold a post. A new list of posts (for example
  search results) has to be added to `patchEverywhere`, or it will show a stale count until refetch.
- Tests cover: one refresh for three parallel 401s, retry with the new token, logout when refresh
  fails, the optimistic state before the server answers, and the rollback.

## How I would explain this in an interview

"The access token lives only in memory, so on reload I ask the refresh endpoint once; the httpOnly
cookie goes automatically. While that's in flight, protected routes show a spinner, not a redirect.
When a token expires mid-session, several requests can 401 together, and because refresh tokens
rotate, I made refresh single-flight: one shared promise, everyone waits on it, then each request
retries once. Likes are optimistic: I patch every cached copy of the post, keep the undo patches,
and roll back if the server says no."
