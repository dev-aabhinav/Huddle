# 0004. Express 5 for the REST API

- Status: Accepted
- Date: 2026-12-16

## Context

The backend serves 25+ REST endpoints and shares its HTTP server with Socket.IO. It needs
middleware (auth, rate limiting, validation, CORS), and its code must be easy to read and explain.

## Decision

Use **Express 5** on Node.js 22 LTS.

- The app is built by `createApp()` (no port) and started by `server.ts`, so tests use Supertest
  against the app in memory.
- Express 5 forwards errors thrown in `async` handlers to the error middleware automatically, which
  removes the try/catch boilerplate Express 4 needed.

## Alternatives considered

- **NestJS.** Rejected: decorators, modules, providers and dependency injection add a lot of
  framework concepts. Good for large teams; for one developer who must explain every line, the
  framework would hide too much of what actually happens per request.
- **Fastify.** Rejected (narrowly): faster and has built-in schema validation, but Express has the
  largest ecosystem and the most documentation, and raw HTTP speed is not the bottleneck here: the
  database and sockets are. Socket.IO also documents Express integration first.
- **Koa / Hono.** Rejected: smaller ecosystems; nothing they offer is needed here.

## Consequences

- Express is minimal, so structure (routes / controllers / services / models) is ours to keep tidy.
- Express itself has no validation; Zod middleware fills that gap (ADR 0015).

## How I would explain this in an interview

"Express 5, because the request pipeline is explicit middleware I can read top to bottom, it has
the biggest ecosystem, and version 5 finally handles async errors natively. Fastify is faster, but
my bottleneck is the database and sockets, not HTTP parsing, and NestJS would hide too much."
