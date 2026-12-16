# Feed query plan check (2026-12-16)

**What:** does the feed query (`author $in [...]`, newest first, limit 21) use the
`{ author: 1, createdAt: -1, _id: -1 }` index without sorting in memory?

**Command** (repo root, MongoDB from `docker compose up -d mongo`):

```bash
npx tsx bench/feed-query-plan.mts
```

**Environment:** cloud development container, 4 vCPU (Intel Xeon), 15 GiB RAM, Node v22.23.5,
MongoDB 8.0.40 in Docker on the same machine. Synthetic data only (2,000 generated posts by 50
generated authors); no real users.

**Raw output:**

```text
MongoDB server: 8.0.40
plan stages: LIMIT > FETCH > SORT_MERGE > IXSCAN
in-memory SORT stage: no
posts in collection: 2000; matching authors: 20 (800 posts)
returned: 21
index keys examined: 40
documents examined: 21
```

**Reading it:** `SORT_MERGE` over `IXSCAN` means MongoDB walks the index range of each of the
20 authors, which is already newest-first, and merges them, so no `SORT` stage runs. It examined
21 documents to return 21, out of 800 matching posts. This is a query-plan check, not a speed
measurement: it claims no timing.
