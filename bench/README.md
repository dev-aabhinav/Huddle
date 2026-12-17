# Benchmarks

Every number quoted anywhere in this project (README, docs, resume) must come from a run whose
raw output is saved in [`results/`](results/), named `YYYY-MM-DD-<what>.md`, with:

- the date and the exact command that was run,
- the machine or hosted service specs (CPU, RAM, Node version, network setup),
- the raw output, and the numbers derived from it.

Checks done so far:

| Check                                                                                            | Script                                       | Result                                              |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------- | --------------------------------------------------- |
| Feed query uses the index with no in-memory sort                                                 | [`feed-query-plan.mts`](feed-query-plan.mts) | [2026-12-16](results/2026-12-16-feed-query-plan.md) |
| WebRTC call setup time, direct and TURN-relayed, two Chromium browsers on one machine (loopback) | [`call-setup.bench.ts`](call-setup.bench.ts) | [2026-12-17](results/2026-12-17-call-setup.md)      |

Planned measurements (scripts arrive in M7):

| Measurement                                                                        | Tool                                  | Status           |
| ---------------------------------------------------------------------------------- | ------------------------------------- | ---------------- |
| REST endpoint count, generated from the router                                     | script over the Express router        | not measured yet |
| Socket.IO concurrent connections, msgs/s, p50/p95/p99 delivery latency, error rate | custom Node load generator (ADR 0017) | not measured yet |
| WebRTC call setup time over a real network (two machines, NAT), median and p95     | Playwright, repeated runs             | not measured yet |
| Image payload reduction (original vs. transformed bytes)                           | script over a fixed image sample set  | not measured yet |

All load-test traffic is synthetic and labelled as load-test traffic; Huddle has no real users.
