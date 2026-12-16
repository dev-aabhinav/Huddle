# 0026. Feed built on read; likes and comments in their own collections with counters

- Status: Accepted
- Date: 2026-12-16

## Context

The feed shows my posts and my friends' posts, newest first, with like and comment counts and
whether I liked each post. Two questions: build the feed when it is **read**, or copy each new post
into every friend's feed when it is **written**? And where do likes and comments live?

## Decision

- **Fan-out on read.** The feed is one query: `Post.find({ author: { $in: [me, ...friends] } })`,
  sorted by `(createdAt, _id)` descending, cursor-paginated. The compound index
  `{ author: 1, createdAt: -1, _id: -1 }` lets MongoDB merge each author's already-sorted index
  range (`SORT_MERGE`) with no in-memory sort. Checked with `explain` in
  [`bench/results/2026-12-16-feed-query-plan.md`](../../bench/results/2026-12-16-feed-query-plan.md):
  21 documents examined for a 21-row page.
- **Likes** are documents `{ post, user }` with a unique index, plus a `likeCount` counter on the
  post. A like only increments the counter if the insert succeeded (no duplicate), so repeated or
  parallel likes count once. `likedByMe` for a page of posts is one `$in` query.
- **Comments** are documents `{ post, author, text }`, with a `commentCount` counter on the post.

## Alternatives considered

- **Fan-out on write (a feed collection per user).** Rejected: each post would be written up to
  1,000 times (once per friend), deleting or editing a post means touching every copy, and the
  read-time query is already index-backed because friend lists are capped at 1,000 (ADR 0025).
  Large networks use it (often mixed with fan-out on read for very popular accounts) because their
  reads vastly outnumber writes and follower counts are unbounded; neither applies here.
- **Likes as an array of user ids on the post.** Rejected: unbounded growth inside one document
  (16 MB limit), and every feed read would load every liker's id just to show a number.
- **Counting likes/comments on every read (`countDocuments`).** Rejected: one extra query per post
  per page. Counters make reads cheap at the cost of keeping them in step on writes.

## Consequences

- The like/comment insert and the counter update are two writes without a transaction. A crash in
  between leaves a counter off by one. Accepted for a display count; it could be recomputed by a
  repair script if ever needed.
- Feed cost grows with the number of friends, bounded by the 1,000-friend cap.
- Sorting needs `_id` as a tiebreak because two posts can share a `createdAt` millisecond; the
  cursor is `{ t, id }` (tested with 7 posts at the identical time).

## How I would explain this in an interview

"The feed is built on read: one query for posts whose author is me or a friend, newest first. A
compound index on author, createdAt and _id lets MongoDB merge each author's sorted range without
sorting in memory; I checked the plan with explain. Fan-out on write makes reads cheaper but each
post becomes up to a thousand writes, which isn't worth it at this size. Likes are separate
documents with a unique index, and the post keeps a counter that only moves when a like is really
new, so double-taps count once."
