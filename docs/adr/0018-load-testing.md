# 0018. Custom Node load generator for Socket.IO delivery latency

- Status: Accepted
- Date: 2026-12-16

## Context

We must measure concurrent connections, messages per second, **end-to-end delivery latency**
(sender emits → recipient receives, p50/p95/p99) and error rate. End-to-end latency needs the
_receiving_ client's timestamp, matched to the sender's message.

## Decision

Write a small load generator in `bench/` with `socket.io-client` (M7):

- opens N authenticated connections (synthetic load-test users, clearly labelled as such),
- pairs them into chats, sends messages at a controlled rate,
- each message carries an id and send time; the recipient records receive time (same machine,
  same clock, so no clock-skew error),
- records latencies in an HDR histogram and reports p50/p95/p99, throughput, errors and dropped
  messages, and saves raw output to `bench/results/`.

## Alternatives considered

- **Artillery (Socket.IO engine).** Rejected as the primary tool: it measures per-virtual-user
  request/ack round trips well, but has no built-in way to match a message sent by one virtual user
  to its arrival at another, which is the number we need. May still be used for a connection-ramp test.
- **k6.** Rejected: Socket.IO support needs a community extension (k6 speaks raw WebSocket), which
  means re-implementing parts of the Socket.IO protocol in the test.
- **Ad-hoc manual testing with browser tabs.** Rejected: not repeatable, not measurable at scale.

## Consequences

- We own ~200 lines of benchmark code, which must itself be correct (unit-tested percentile math).
- The load generator and server share a machine in local runs, which affects results; each result
  file states the machine and setup.

## How I would explain this in an interview

"I wrote a small socket.io-client load generator because the number I wanted, delivery latency
from one user's send to another user's receive, isn't something Artillery or k6 measure out of the
box. Sender and receiver run on the same machine, so there's no clock skew, and the histogram,
command and machine specs are saved with every result."

## Amendment (M7, 2026-12-17)

The generator was built as [`bench/socket-load.mts`](../../bench/socket-load.mts). It differs from
the plan above in two ways:

- **No histogram.** It keeps every latency sample and reports exact nearest-rank percentiles,
  which is simple enough at up to 60,000 samples per run. The percentile function has no unit
  test. It is a few lines, kept next to its explanation in the script.
- **What is saved.** Each run saves the full JSON output: config, machine, counters and the
  generator's own event-loop delay, which shows whether the generator itself was the bottleneck.

Results are in [`bench/results/2026-12-17-socket-load.md`](../../bench/results/2026-12-17-socket-load.md).
The first runs found the API and MongoDB saturated at about 500 messages/s. Cutting the send path
from 9 database round trips to 6 doubled what the same stack sustained, which was confirmed by
alternating the old and new images.
