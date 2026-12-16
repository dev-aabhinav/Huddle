# 0003. TypeScript for server and client

- Status: Accepted
- Date: 2026-12-16

## Context

Huddle passes many structured payloads around: REST bodies, socket event payloads, Redux state,
Mongoose documents. A misspelt field (`chatID` vs `chatId`) in plain JavaScript only shows up at
runtime, often as a silent `undefined`.

## Decision

Use **TypeScript in strict mode** for both server and client.

- Server: compiled with `tsc` to `dist/` for production; run with `tsx` (no separate build step)
  in development. ES modules with `module: NodeNext`, so imports follow Node's real rules.
- Client: Vite strips types for speed; `tsc --noEmit` type-checks in `npm run build` and CI.
- TypeScript 6.0 is used, not 7.0: typescript-eslint (the linter's TypeScript support) does not yet
  support TypeScript 7 (it requires `<6.1` at the time of writing).

Runtime validation (Zod, ADR 0015) is still needed at the edges: TypeScript types disappear at
runtime and cannot check what a client actually sends.

## Alternatives considered

- **Plain JavaScript.** Rejected: no compile-time checking of payload shapes across files, and
  weaker editor autocomplete. Simpler to start, but bugs move from compile time to runtime.
- **JavaScript + JSDoc type comments.** Rejected: gives some checking without a build step, but the
  syntax is clumsy for generics and union types, and it is less common in industry codebases.

## Consequences

- A compile step for the server and more syntax to learn (types, generics, `import type`).
- Server imports use `.js` extensions for `.ts` files (`import { x } from './app.js'`), because
  Node runs the compiled `.js` files and TypeScript does not rewrite import paths.
- Zod schemas give both runtime checks and static types (`z.infer`), so each shape is written once.

## How I would explain this in an interview

"Strict TypeScript on both sides, because the app is mostly payloads moving between client, server
and sockets, and a typo there is a silent runtime bug in JavaScript. Types vanish at runtime, so I
still validate every request with Zod and derive the TypeScript types from the same schema."
