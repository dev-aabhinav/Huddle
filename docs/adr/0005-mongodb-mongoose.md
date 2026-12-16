# 0005. MongoDB with Mongoose

- Status: Accepted
- Date: 2026-12-16

## Context

Data: users, friend requests, posts with comments and likes, stories that expire, chats, messages,
notifications, call history. Access patterns are mostly "by owner/chat, newest first, paginated".
Stories must disappear after 24 hours.

## Decision

Use **MongoDB** (MongoDB Atlas free cluster in production, Docker locally) with **Mongoose** as the
ODM (object-document mapper).

- Every query pattern gets a matching compound index (for example `messages: { chat: 1, seq: -1 }`),
  documented in `docs/ARCHITECTURE.md`.
- Stories use a **TTL index** on `expiresAt`, so MongoDB deletes them itself.
- Unique indexes enforce invariants the app relies on (unique email/username; unique
  `(sender, clientMessageId)` for idempotent messages, ADR 0021).

## Alternatives considered

- **PostgreSQL.** Rejected (narrowly): a strong choice; friendships and likes are relational, and
  transactions plus foreign keys would help. But chat messages and posts are document-shaped,
  MongoDB's TTL indexes give story expiry for free (Postgres needs a scheduled job), and the
  MERN stack is the stated goal of this project. Trade-off accepted: we enforce some relations in
  application code.
- **MySQL.** Rejected for the same reasons as PostgreSQL, with weaker JSON support.
- **Native MongoDB driver without Mongoose.** Rejected: Mongoose adds schemas, defaults,
  validation and index declarations in one place, which keeps models readable. The cost is an
  extra layer and some performance; `.lean()` is used on hot read paths to skip document hydration.

## Consequences

- No foreign keys: deleting a user must clean up their data explicitly (handled in the delete-account flow).
- Free cluster limits (512 MB storage, ~100 ops/s) are fine for a demo, not for load tests;
  load tests run against local MongoDB, and results say so.
- Multi-document atomicity needs transactions (requires a replica set); we design to avoid needing
  them (single-document atomic updates such as `$inc`, `$addToSet`).

## How I would explain this in an interview

"MongoDB with Mongoose, because posts and messages are document-shaped, access is almost always
'by chat or owner, newest first', which one compound index serves, and TTL indexes expire stories
for free. The trade-off is no foreign keys, so I clean up related data explicitly and lean on
single-document atomic operators instead of transactions."
