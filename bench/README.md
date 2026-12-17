# Benchmarks

Every number quoted anywhere in this project (README, docs, resume) must come from a run whose
raw output is saved in [`results/`](results/), named `YYYY-MM-DD-<what>.md`, with:

- the date and the exact command that was run,
- the machine or hosted service specs (CPU, RAM, Node version, network setup),
- the raw output, and the numbers derived from it.

Checks done so far:

| Check                                                                                                                       | Script                                               | Result                                              |
| --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------- |
| Feed query uses the index with no in-memory sort                                                                            | [`feed-query-plan.mts`](feed-query-plan.mts)         | [2026-12-16](results/2026-12-16-feed-query-plan.md) |
| WebRTC call setup time, direct and TURN-relayed, two Chromium browsers on one machine (loopback)                            | [`call-setup.bench.ts`](call-setup.bench.ts)         | [2026-12-17](results/2026-12-17-call-setup.md)      |
| REST endpoint count, generated from the Express router                                                                      | [`endpoint-count.mts`](endpoint-count.mts)           | [2026-12-17](results/2026-12-17-endpoint-count.md)  |
| Socket.IO load: connections, messages/s, delivery and ack latency (p50/p95/p99), error rate, two API instances behind Nginx | [`socket-load.mts`](socket-load.mts)                 | [2026-12-17](results/2026-12-17-socket-load.md)     |
| Redis outage drill under load (Redis killed, then started empty)                                                            | [`socket-load.mts`](socket-load.mts) + `docker kill` | [2026-12-17](results/2026-12-17-redis-outage.md)    |

Not measured yet:

| Measurement                                                                    | Tool                                 | Status                                            |
| ------------------------------------------------------------------------------ | ------------------------------------ | ------------------------------------------------- |
| WebRTC call setup time over a real network (two machines, NAT), median and p95 | Playwright, repeated runs            | not measured yet (needs the deployed app, M8)     |
| Image payload reduction (original vs. transformed bytes)                       | script over a fixed image sample set | not measured yet (needs a Cloudinary account, M8) |

All load-test traffic is synthetic and labelled as load-test traffic; Huddle has no real users.
