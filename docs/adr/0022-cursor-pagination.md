# 0022. Cursor-based pagination

- Status: Accepted
- Date: 2026-12-16

## Context

The feed, chat history, comments and notifications are long lists that grow while the user is
scrolling. New items arrive at the top constantly.

## Decision

Use **cursor (keyset) pagination** everywhere a list can grow:

- Feed, comments, notifications: sort by `(createdAt desc, _id desc)`; the cursor is an opaque
  base64url string encoding the last item's `createdAt` and `_id`. The next page queries
  "items older than the cursor" using a matching compound index.
- Chat history: sort by `seq desc`; the cursor is the lowest `seq` already loaded.
- Responses look like `{ items: [...], nextCursor: string | null }`; `limit` is capped (max 50).

## Alternatives considered

- **Offset pagination (`skip`/`limit`, `?page=3`).** Rejected: when new posts arrive, every item
  shifts down, so the next page repeats items the user already saw (or skips some). `skip(n)` also
  makes MongoDB walk past n documents, so deep pages get slower.
- **Cursor on `createdAt` alone.** Rejected: two items with the same timestamp could be skipped or
  repeated; `_id` breaks ties.

## Consequences

- No "jump to page 7" (not needed for infinite scroll).
- Each list needs a compound index matching its sort, documented in `docs/ARCHITECTURE.md`.

## How I would explain this in an interview

"Lists use keyset pagination: the cursor encodes the last item's createdAt and _id, and the next
page asks for items strictly older than that, served by a compound index. Offset pagination
repeats or skips items when new posts arrive at the top, and skip gets slower the deeper you go."
