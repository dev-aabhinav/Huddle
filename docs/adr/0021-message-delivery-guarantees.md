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
   `seq > lastSeqSeen`; there are no gaps, because `seq` is gap-free per chat.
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

## How I would explain this in an interview

"The client tags each message with a UUID, the server writes it to MongoDB with a unique index on
sender plus that UUID and only then acks and broadcasts. Retries are therefore safe, and nothing is
shown that isn't stored. Each chat has an atomic sequence counter, so order doesn't depend on
clocks, and after a reconnect the client just asks for everything after the last seq it saw."
