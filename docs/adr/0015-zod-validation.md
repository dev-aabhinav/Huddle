# 0015. Zod for input validation

- Status: Accepted
- Date: 2026-12-16

## Context

Every REST endpoint and socket event receives untrusted input. TypeScript types do not exist at
runtime, so they cannot reject a malformed request. Unvalidated input leads to crashes, NoSQL
injection (for example `{ "email": { "$ne": null } }`) and bad data in the database.

## Decision

Use **Zod 4** schemas for:

- environment variables at startup (`server/src/config/env.ts`),
- every REST request (`body`, `params`, `query`) via a `validate(schema)` middleware that returns
  `400` with field-level errors,
- every socket event payload, checked at the top of each handler; invalid payloads get an error ack.

Types are derived from the schemas (`z.infer`), so each shape is written once.

## Alternatives considered

- **Joi.** Rejected: mature and expressive, but has no type inference; we would write each shape
  twice (Joi schema + TypeScript type) and keep them in sync by hand.
- **express-validator.** Rejected: chain-based and tied to Express requests, so it cannot also
  validate socket payloads or environment variables.
- **Mongoose validation only.** Rejected: it runs at save time, too late: bad input has already
  reached our logic, and it does not cover queries, params or socket events.

## Consequences

- One small dependency used everywhere; consistent error format for the client.
- Schemas strip unknown keys by default, which also blocks mass-assignment
  (for example a client sending `"role": "admin"` in a profile update).

## How I would explain this in an interview

"Every input, whether REST body, query, socket payload or environment variable, goes through a Zod
schema, because TypeScript types vanish at runtime. Zod infers the TypeScript type from the
schema, so there's one source of truth, and stripping unknown keys also blocks NoSQL-operator
injection and mass assignment."
