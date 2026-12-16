# 0025. Friendships stored as id arrays on both users; requests exist only while pending

- Status: Accepted
- Date: 2026-12-16

## Context

Friendship is mutual and needs to answer, fast and often: "is X my friend?" (every profile view,
later every post and chat permission check), "list my friends", "whose posts go in my feed" (M3),
and "friends of my friends" for suggestions. Friend requests have a short life: sent, then
accepted, rejected or cancelled.

## Decision

- Each user document holds `friends: ObjectId[]`. Becoming friends adds each id to the other's
  array with `$addToSet` (no duplicates even if run twice); unfriending `$pull`s both. The two
  updates go in one `bulkWrite` (one round trip).
- The array is capped at **1,000 friends** (`MAX_FRIENDS`), checked before accepting, so a user
  document stays far below MongoDB's 16 MB document limit (1,000 ids take about 17 kB in BSON).
- A multikey index on `friends` supports "who has X as a friend" (used when deleting an account).
- A `FriendRequest` document exists **only while the request is pending**. Accept, reject and
  cancel delete it. A unique index on `{ from, to }` stops duplicate requests, including two sent
  at the same moment. If B already asked A, A's request to B accepts B's request instead of
  creating a second one.

## Alternatives considered

- **A separate `friendships` collection (one document per pair).** Rejected for now: every
  "is friend?" check and the feed query would need an extra query or `$lookup`, while the array is
  already loaded with the user. It scales better for users with huge friend counts, which a
  1,000-friend cap rules out.
- **Keeping requests with a status field (`pending | accepted | rejected`).** Rejected: the history
  has no use in the app, and the unique `{from, to}` index would then block sending a new request
  after a rejection unless it were made partial. Deleting finished requests keeps the collection
  small and the rules simple.
- **A multi-document transaction for the two updates.** Rejected: transactions need a replica set
  (extra setup locally and in CI) for little gain here, see Consequences.

## Consequences

- `bulkWrite` is not atomic across the two documents. If the server crashed between the two
  updates, the friendship would be one-sided. Both updates are idempotent (`$addToSet`/`$pull`), so
  repeating the action repairs it. Accepted for a social app; money-like data would need a
  transaction.
- Friend lists are paginated by querying `users` with `_id: { $in: friends }`, sorted by username.
- Suggestions are an aggregation over my friends' `friends` arrays ($unwind, $group, $sort), which
  runs inside MongoDB.

## How I would explain this in an interview

"Each user keeps an array of friend ids, capped at 1,000, so checking friendship is free once the
user is loaded and the feed query is just `author: { $in: friends }`. Requests are documents that
live only while pending, with a unique index on (from, to) so even simultaneous duplicate requests
are blocked. The trade-off is that adding a friend writes two documents without a transaction, but
both writes are idempotent, so a retry fixes a half-finished one."
