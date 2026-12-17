# 0016. React + Vite + Redux Toolkit (with RTK Query) + Tailwind

- Status: Accepted
- Date: 2026-12-16

## Context

The frontend is a single-page app behind login: chat, feed, calls. Much state is shared across
screens and updated by socket events from outside React's normal flow (a message arrives while you
are on the feed, so the unread badge must update). The brief asks for Redux Toolkit.

## Decision

- **React 19 + Vite** (dev server with instant reload; production build to static files for Vercel).
- **Redux Toolkit** for global client state: auth session, socket status, presence, active call,
  unread counts, theme.
- **RTK Query** (part of Redux Toolkit) for server data: fetching, caching and invalidation of
  REST resources (profiles, friends, feed, chat history), with automatic token refresh on 401.
- Socket events dispatch Redux actions or update RTK Query's cache (`updateQueryData`), so one store
  holds both REST-loaded and pushed data.
- **React Router** for routes, with a `<RequireAuth>` wrapper for protected pages.
- **Tailwind CSS 4** with a class-based `dark` variant for dark mode.

## Alternatives considered

- **Next.js.** Rejected: server rendering and SEO bring little to a logged-in, real-time app, and
  it would complicate hosting (a Node runtime instead of static files) and the socket client setup.
- **Zustand.** Rejected (narrowly): smaller and simpler than Redux, but the brief asks for Redux
  Toolkit, and Redux DevTools' action log is valuable for debugging socket-driven updates.
- **React Query (TanStack Query) + another state library.** Rejected: excellent, but RTK Query gives
  the same caching inside the same Redux store, so socket handlers update one place.
- **CSS Modules or styled-components.** Rejected: more files and naming for a small team; Tailwind
  keeps styles next to markup and makes responsive/dark variants one prefix away.

## Consequences

- Built in M4. How the client handles the session, token refresh and optimistic likes is in
  [ADR 0028](0028-client-session-and-cache-updates.md). React Router v8 is used in data-router mode
  (`createBrowserRouter`), and tests use Mock Service Worker to fake the API at the network level.

- Redux adds boilerplate compared with Zustand; RTK's `createSlice` keeps it small.
- RTK Query cache updates from sockets need care (ordering, deduplication by message id),
  covered by tests in M5.

## How I would explain this in an interview

"React with Vite, and Redux Toolkit because socket events change shared state from outside any one
component, like unread badges, presence and incoming calls. RTK Query handles REST caching in the
same store, so when a socket message arrives I patch the cached chat history directly instead of
refetching. I skipped Next.js because SSR does nothing for a logged-in real-time app."
