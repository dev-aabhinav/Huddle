# 0017. Testing: Vitest, Supertest, socket.io-client, Playwright, against a real database

- Status: Accepted
- Date: 2026-12-16

## Context

Bugs in this app hide in the joins between parts: auth middleware + routes, socket handlers +
database, two browsers + signaling. Tests must be fast and deterministic so CI stays green and trustworthy.

## Decision

| Layer               | Tool                                 | What it covers                                                            |
| ------------------- | ------------------------------------ | ------------------------------------------------------------------------- |
| Unit                | **Vitest**                           | pure logic: env parsing, cursor encoding, token helpers                   |
| REST integration    | **Vitest + Supertest**               | real Express app in memory + real MongoDB                                 |
| Socket integration  | **Vitest + socket.io-client**        | real Socket.IO server on a random port, several clients                   |
| Frontend components | **Vitest + Testing Library + jsdom** | components and slices, `fetch` stubbed                                    |
| End to end          | **Playwright**                       | two browser contexts: chat flow and a WebRTC call with fake media devices |

- **Real MongoDB and Redis, not mocks.** Docker Compose locally, service containers in CI. Each test
  file uses its own randomly named database, so files run in parallel without interfering.
- Outside services (Cloudinary, email, TURN credentials) are replaced at their boundary (fake email
  outbox, mocked Cloudinary client).
- No sleeps for timing: tests wait on events/acks or use fake timers.

## Alternatives considered

- **Jest.** Rejected: works, but needs extra configuration for ES modules and TypeScript; Vitest
  runs both natively with a Jest-compatible API and is the same runner as the Vite frontend.
- **mongodb-memory-server.** Rejected: downloads a MongoDB binary at test time (slow, and blocked on
  restricted networks); a Docker service gives the exact production engine version.
- **Mocha + Chai.** Rejected: more pieces to assemble (runner, assertions, mocks) for the same result.
- **Cypress.** Rejected: Playwright handles multiple browser contexts in one test, which a two-person
  call test needs, and has built-in fake camera/microphone flags for Chromium.

## Consequences

- Running server tests needs Docker (or a local MongoDB). Documented in the README quick start.
- Socket and E2E tests are slower than unit tests; kept focused on critical flows.

## How I would explain this in an interview

"Integration-heavy: Supertest against the real Express app and a real MongoDB, socket tests with
real socket.io-client connections, and a Playwright test that opens two browsers and places a
video call with fake media devices. Each test file gets its own database, so tests run in parallel
and never share state."
