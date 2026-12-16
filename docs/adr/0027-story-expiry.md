# 0027. Stories expire with a query filter, a sweeper and a delayed TTL index

- Status: Accepted
- Date: 2026-12-16

## Context

Stories disappear 24 hours after posting. Each story has an image in Cloudinary that must be
deleted too, or storage (and the free-plan credits) leaks forever. MongoDB's TTL index deletes
documents automatically, but it runs roughly once a minute, and it deletes silently: our code
never learns which images belonged to the deleted stories.

## Decision

Three layers:

1. **Every query filters `expiresAt > now`**, so an expired story disappears from the API at the
   exact second, whatever the cleanup timing.
2. **A sweeper** in each server process runs every 10 minutes: it finds expired stories, claims
   each with `findOneAndDelete({ _id, expiresAt <= now })`, then deletes its image. Claiming
   first means two instances sweeping at once handle each story exactly once (tested with two
   parallel sweeps).
3. **A TTL index with a 6-hour delay** (`expireAfterSeconds: 21600` on `expiresAt`) as a safety
   net: if the sweeper is down for hours, the documents are still removed eventually (their images
   would then need a manual cleanup, which the logs make visible).

## Alternatives considered

- **TTL index alone (`expireAfterSeconds: 0`).** Rejected: leaks every story image in Cloudinary.
- **Sweeper alone.** Rejected: a bug or long outage would let expired documents pile up forever.
- **Cloudinary-side expiry** (tag uploads and delete by tag with a scheduled job). Rejected: needs
  Cloudinary admin API calls on a schedule outside our tested code; same complexity, less control.
- **A separate scheduled worker process.** Rejected for now: a free host gives one web process.
  The claim-then-delete design already makes running the sweeper in every instance safe (M7 runs
  two instances).

## Consequences

- At most 20 live stories per user (`STORY_LIMIT`) to bound image storage.
- A sleeping free-tier server doesn't sweep; it catches up on wake. Expired stories are hidden
  either way.

## How I would explain this in an interview

"Expiry is enforced in every query, so it is exact. Deletion is a sweeper that claims each expired
story with an atomic findOneAndDelete before deleting its Cloudinary image, so several instances
can sweep at once without double work. A TTL index set six hours later is the safety net. A plain
TTL index would delete the documents but silently leave every image in Cloudinary."
