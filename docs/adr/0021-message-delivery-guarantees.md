# 0021. Message delivery: persist-then-deliver, client IDs, per-chat sequence numbers

- Status: Accepted
- Date: 2026-12-16

## Context

A chat message must never be lost and never shown twice, even when:

- the sender's connection drops after sending but before the server's reply (the client retries),
- the recipient is offline or reconnecting when the message is sent,
- the server restarts between receiving and broadcasting.

Messages must also appear in the same order for everyone in a chat.

## Decision

1. **Client-generated id:** the sender creates a UUID `clientMessageId` and shows the message as
   "sending" right away (optimistic UI).
2. **Persist first:** the server validates, then saves the message in MongoDB. A **unique index on
   `(sender, clientMessageId)`** makes a retry harmless: a duplicate insert fails with a duplicate-key
   error, and the server returns the already-saved message instead (idempotency).
3. **Per-chat sequence number:** before inserting, the server atomically increments the chat's
   `lastSeq` (`findOneAndUpdate` with `$inc`) and stores it on the message as `seq`. Order is
   defined by `seq`, not by clocks.
4. **Ack, then broadcast:** the server acks the sender with the saved message (`_id`, `seq`,
   `createdAt`), then emits `message:new` to the chat room. Only after the database write
   succeeds is anything emitted, so no client ever sees a message that is not stored.
5. **Sender retry:** if no ack arrives within a timeout, the client resends with the same
   `clientMessageId` (at-least-once sending + idempotent storage = no duplicates).
6. **Client dedupe:** clients merge messages by `_id` / `clientMessageId`, so an ack and a broadcast
   of the same message render once.
7. **Catch-up after reconnect:** for each open chat the client asks REST for messages with
   `seq > lastSeqSeen`. This never depends on `seq` being gap-free (see the M5 amendment below).
8. **Receipts:** delivered/read are tracked as "highest seq delivered/read" per member, which is one
   number per member instead of a flag per message.

## Alternatives considered

- **Emit first, save in the background.** Rejected: if the save fails or the server crashes,
  recipients saw a message that does not exist.
- **Order by `createdAt` timestamps.** Rejected: clocks on multiple instances drift, and two
  messages in the same millisecond have no defined order. Gaps cannot be detected from timestamps either.
- **Order by ObjectId.** Rejected for the same reason: ObjectIds are only roughly time-ordered across processes.
- **Exactly-once delivery through a broker.** Rejected: very complex; at-least-once plus idempotency
  gives the same user-visible result.
- **Per-message read flags.** Rejected: a 50-member group reading 1,000 messages would mean 50,000
  writes; a per-member high-water mark is one write per member.

## Consequences

- One extra write per message (the `$inc` on the chat). Very busy group chats contend on that one
  document; acceptable here, and discussed in `docs/SYSTEM_DESIGN.md`.
- Clients need retry and dedupe logic (tested in M5).

## Amendment (M5, 2026-12-17): what the implementation taught us

- **`seq` can have gaps.** The number is taken (`$inc`) before the message is inserted. If the
  insert then fails (database error, or a duplicate-key race with a retry of the same message),
  that number is never used. Making `seq` gap-free would need a transaction around both writes
  for every message. Gaps are harmless here because nothing waits for a missing number: catch-up
  asks for `seq > N`, and display order only needs `seq` to increase.
- **Unread counts can over-count by a gap.** The count is `lastSeq − lastReadSeq`, so a gap inside
  the unread range adds one. Gaps need a failed write, so this is rare; reading the chat resets it
  to zero. Accepted instead of counting documents on every chat-list load.
- **Duplicates are checked before taking a number.** A retry first looks up
  `(sender, clientMessageId)` and returns the stored message, so the common retry does not burn a
  `seq`. The unique index still catches two copies arriving at the same moment.
- **A reused `clientMessageId` in a different chat** is refused (`CLIENT_ID_REUSED`) instead of
  returning a message from another chat.
- **Membership is part of the `$inc` filter** (`{ _id, 'members.user': me }`), so someone removed
  from a group cannot slip a message in between a membership check and the write.
- **Image messages go over REST** (`POST /api/chats/:id/messages`, multipart), because Socket.IO
  messages are capped at 64 KB and uploads already have limits, type checks and Cloudinary there.
  They use the same `clientMessageId`, the same `send` code and the same `message:new` broadcast.

## How I would explain this in an interview

"The client tags each message with a UUID, the server writes it to MongoDB with a unique index on
sender plus that UUID and only then acks and broadcasts. Retries are therefore safe, and nothing is
shown that isn't stored. Each chat has an atomic sequence counter, so order doesn't depend on
clocks, and after a reconnect the client just asks for everything after the last seq it saw."

## Amendment (M7, 2026-12-17): when catch-up starts

Catch-up now starts on the server's `session:ready` event, not on the socket's `connect`. The
server sends `session:ready` once the socket has joined its chat rooms. Starting on `connect` left
a window of a few milliseconds: a message stored after the catch-up query but before the room
join was neither returned nor delivered live. Two instances made the window visible in tests.
The server also sends `session:ready` to its open sockets after a Redis outage, so clients fetch
the messages other instances could not deliver meanwhile
([ADR 0031](0031-running-several-instances.md)).
