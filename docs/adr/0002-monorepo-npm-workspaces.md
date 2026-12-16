# 0002. One repository with npm workspaces

- Status: Accepted
- Date: 2026-12-16

## Context

Huddle has a backend (`server/`), a frontend (`client/`), benchmarks (`bench/`) and deployment
files (`deploy/`). They change together: a new socket event touches server and client in one change.

## Decision

Keep everything in one Git repository and use **npm workspaces** (`"workspaces": ["server", "client"]`
in the root `package.json`). One `npm ci` at the root installs both; `npm test` runs every
workspace's tests. Shared dev tools (ESLint, Prettier) live at the root.

## Alternatives considered

- **Two repositories (frontend and backend).** Rejected: a feature that spans both needs two pull
  requests that must be merged in lockstep, and CI cannot test them together.
- **Turborepo / Nx.** Rejected: they add task caching and dependency graphs that pay off with many
  packages; with two packages they are extra concepts to learn and explain for no real gain.
- **pnpm or Yarn workspaces.** Rejected: they work well, but npm ships with Node, so there is
  nothing extra to install on a laptop, in CI or on the hosting platform.

## Consequences

- One lockfile (`package-lock.json`) at the root pins every dependency for both apps.
- Commands run per workspace with `-w server` / `-w client`, or for all with `--workspaces`.
- If a shared package (for example socket event types) is needed later, it can be added as a third
  workspace.

## How I would explain this in an interview

"It's a monorepo with npm workspaces, because the server and client change together, especially
socket events. One install, one lockfile, one CI run. I skipped Turborepo or Nx because with two
packages their caching doesn't buy anything."
