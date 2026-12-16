# REST API reference

Base path: `/api`. All request and response bodies are JSON.
Errors always look like `{ "error": { "code": "SOME_CODE", "message": "..." } }`.

The endpoint count quoted in the README is generated from the router by a script (M7), not
counted by hand.

## Built

### `GET /api/health`: liveness

Is the process up and answering HTTP? Does not touch the database.

```json
200 { "status": "ok", "uptimeSeconds": 42 }
```

### `GET /api/health/ready`: readiness

Can the API serve real requests right now? Pings MongoDB.

```json
200 { "status": "ready", "checks": { "mongo": "up" } }
503 { "status": "not_ready", "checks": { "mongo": "down" } }
```

### Any unknown route

```json
404 { "error": { "code": "NOT_FOUND", "message": "No route for GET /api/whatever" } }
```

## Planned

Documented in full as each milestone lands: auth (M1); users, friends and uploads (M2); posts,
comments and stories (M3); chats and messages (M5); calls (M6).
