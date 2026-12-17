# Huddle architecture

> **Version 3 (M4).** Describes the target design. Each section says what is **built** and what is
> **planned** (with its milestone). Built so far: API skeleton, health checks, authentication,
> profiles, friends, media, feed, stories, and the React web app.
> Decisions are explained in the [ADRs](adr/README.md).

## 1. Components

```mermaid
flowchart LR
    subgraph Browser["Browser (React + Redux Toolkit)"]
      UI[Pages and components]
      Store[Redux store<br/>slices + RTK Query cache]
      SockC[Socket.IO client]
      RTC[RTCPeerConnection]
    end

    subgraph Vercel
      Static[Static frontend files]
      Rewrite["/api/* rewrite"]
    end

    subgraph API["Huddle API (Node.js, Express 5, Socket.IO)"]
      REST[REST routes<br/>auth, users, friends, posts, stories, chats, calls]
      WS[Socket.IO server<br/>chat, presence, receipts, notifications, call signaling]
    end

    Mongo[(MongoDB)]
    Redis[(Redis<br/>pub/sub + presence)]
    Cld[Cloudinary<br/>storage + CDN transforms]
    Mail[Email provider]
    TURN[STUN / TURN]
    Peer[Other user's browser]

    UI --> Store
    Store -- "fetch /api/..." --> Rewrite --> REST
    SockC <-- "WebSocket (JWT in handshake)" --> WS
    REST --> Mongo
    WS --> Mongo
    WS <--> Redis
    REST -- uploads --> Cld
    UI -- "image URLs with transforms" --> Cld
    REST --> Mail
    RTC <-. "audio/video, peer to peer" .-> Peer
    RTC -. "NAT traversal" .-> TURN
```

| Component                           | Role                                                                  | Status            |
| ----------------------------------- | --------------------------------------------------------------------- | ----------------- |
| Express app (`server/src/app.ts`)   | middleware pipeline, REST routes, error handling                      | **built (M0–M3)** |
| Health checks                       | liveness `/api/health`, readiness `/api/health/ready` (pings MongoDB) | **built (M0)**    |
| Config (`server/src/config/env.ts`) | validates environment variables at startup with Zod                   | **built (M0)**    |
| Auth                                | sign-up + OTP, login, refresh rotation, password flows                | **built (M1)**    |
| Profiles, friends, media            | profiles, friend requests, search, Cloudinary uploads                 | **built (M2)**    |
| Feed and stories                    | posts, likes, comments, stories with expiry                           | **built (M3)**    |
| Frontend                            | React, routing, Redux Toolkit, pages                                  | **built (M4)**    |
| Socket.IO server                    | chat, presence, receipts, notifications                               | planned (M5)      |
| Call signaling                      | WebRTC offer/answer/ICE relay, call state                             | planned (M6)      |
| Redis adapter + load balancer       | multi-instance fan-out                                                | planned (M7)      |

### Web app structure (built, M4; [ADR 0016](adr/0016-frontend-stack.md), [ADR 0028](adr/0028-client-session-and-cache-updates.md))

```mermaid
flowchart TB
    main["main.tsx<br/>makeStore · applyTheme · createBrowserRouter"] --> App["App.tsx<br/>Provider + SessionBootstrap + RouterProvider"]
    App --> Routes["routes.tsx"]
    Routes --> Guest["GuestOnly + AuthLayout<br/>/login /signup /forgot-password"]
    Routes --> Open["AuthLayout<br/>/verify /reset-password"]
    Routes --> Auth["RequireAuth + Layout<br/>/ /friends /search /u/:username /posts/:id /settings"]
    Auth --> Pages["pages/*"] --> Components["components/*<br/>PostCard, Composer, Stories, FriendButton..."]
    Pages -- "useXQuery / useXMutation hooks" --> RTKQ
    subgraph Store["Redux store (app/store.ts)"]
      AuthSlice["auth slice<br/>status · accessToken · user"]
      ThemeSlice["theme slice"]
      RTKQ["RTK Query cache 'api'<br/>authApi · usersApi · friendsApi · postsApi · storiesApi"]
    end
    RTKQ --> BQ["baseQueryWithReauth<br/>adds Bearer token · refreshes once on 401"]
    BQ -- "fetch /api/... (credentials: include)" --> API[(Huddle API)]
    ThemeSlice -. "listener middleware" .-> HTML["&lt;html class='dark'&gt; + localStorage"]
```

| Piece                              | What it does                                                                                                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `client/src/api/*`                 | one `createApi` with endpoints injected per feature; tags (`Feed`, `Friends`, `Profile`...) say what to refetch after a write    |
| `client/src/features/*`            | plain Redux slices: `auth` (session) and `theme`                                                                                 |
| `client/src/components/guards.tsx` | `RequireAuth` shows a spinner while the session is checked, then redirects anonymous users to `/login` with the page they wanted |
| Infinite lists                     | feed, comments, friends, search and profile posts use RTK Query infinite queries driven by the API's `nextCursor`                |
| Dark mode                          | an inline script in `index.html` sets the class before React loads (no light flash); the theme slice keeps it in sync            |
| Tests                              | Vitest + Testing Library + user-event; Mock Service Worker answers `/api/*` at the network level                                 |

## 2. Two communication layers

|                    | REST (`/api/...`)                                          | Socket.IO                                                                |
| ------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| Used for           | loading and changing data: profile, feed, history, uploads | things that _just happened_: new message, typing, presence, call signals |
| Auth               | `Authorization: Bearer <access token>`                     | access token in the handshake `auth` field, checked once on connect      |
| Shape              | request → response                                         | events both ways, with acknowledgements                                  |
| After a disconnect | —                                                          | client re-fetches missed data through REST                               |

## 3. Request pipeline (built in M0–M1)

```mermaid
flowchart LR
    Req[HTTP request] --> L[pino-http<br/>request log] --> H[helmet<br/>security headers] --> C[cors<br/>allow CLIENT_ORIGIN] --> J[express.json<br/>100 kB limit] --> CP[cookie-parser] --> R{route match?}
    R -- "/api/health" --> HR[health router]
    R -- "/api/auth" --> RL[rate limiter] --> O[origin check<br/>refresh, logout] --> A[requireAuth<br/>protected routes] --> AR[auth handler<br/>Zod parse → service]
    R -- no --> NF[notFound → 404 JSON]
    AR -- throws --> EH[errorHandler<br/>AppError → its status<br/>ZodError → 400<br/>other → 500]
```

Layers inside the API:

| Layer         | Example                                  | Knows about HTTP?                                |
| ------------- | ---------------------------------------- | ------------------------------------------------ |
| Route handler | `routes/auth.ts`                         | yes: parses input, sets cookies and status codes |
| Service       | `services/auth.ts`, `services/tokens.ts` | no: plain functions, reusable from sockets (M5)  |
| Model         | `models/User.ts`                         | no: schema, indexes                              |

## 4. Data model (users, sessions, codes, friends, posts, likes, comments and stories built; the rest planned)

```mermaid
erDiagram
    USER ||--o{ REFRESH_TOKEN : has
    USER ||--o{ VERIFICATION_CODE : has
    USER ||--o{ FRIEND_REQUEST : sends
    USER ||--o{ POST : writes
    POST ||--o{ LIKE : has
    USER ||--o{ LIKE : gives
    POST ||--o{ COMMENT : has
    USER ||--o{ STORY : posts
    CHAT ||--o{ MESSAGE : contains
    USER }o--o{ CHAT : "member of"
    USER ||--o{ NOTIFICATION : receives
    USER ||--o{ CALL : "takes part in"

    USER {
      ObjectId _id
      string email "unique"
      string username "unique"
      string passwordHash "argon2id"
      string name
      string bio
      string avatarPublicId "Cloudinary"
      string privacy "public | friends"
      ObjectId[] friends "max 1000, both sides (ADR 0025)"
      string[] searchTerms "name words + username, lowercase"
      bool emailVerified
      date passwordChangedAt
      date unverifiedExpiresAt "TTL: unverified sign-ups"
      date lastSeenAt
    }
    VERIFICATION_CODE {
      ObjectId user
      string purpose "verify_email | reset_password"
      string codeHash "HMAC-SHA256"
      int attempts "max 5"
      date expiresAt "TTL index"
    }
    REFRESH_TOKEN {
      string tokenHash "SHA-256, unique"
      ObjectId user
      string family "one per login"
      date usedAt
      date revokedAt
      date expiresAt "TTL index"
    }
    FRIEND_REQUEST {
      ObjectId from
      ObjectId to
      date createdAt "exists only while pending"
    }
    POST {
      ObjectId author
      string text
      string[] imagePublicIds "max 4"
      int likeCount "counter (ADR 0026)"
      int commentCount "counter"
      date createdAt
    }
    LIKE {
      ObjectId post
      ObjectId user
      date createdAt
    }
    COMMENT {
      ObjectId post
      ObjectId author
      string text
      date createdAt
    }
    STORY {
      ObjectId author
      string imagePublicId
      string caption
      ObjectId[] viewers "friends only, so bounded"
      date expiresAt "TTL 6 h after expiry (ADR 0027)"
    }
    CHAT {
      string type "direct | group"
      string name
      object[] members "user, role, lastReadSeq, lastDeliveredSeq"
      int lastSeq "atomic counter"
      date lastMessageAt
    }
    MESSAGE {
      ObjectId chat
      int seq "per-chat order"
      ObjectId sender
      string clientMessageId "UUID from client"
      string text
      string imagePublicId
      date createdAt
    }
    NOTIFICATION {
      ObjectId user
      string type
      ObjectId actor
      bool read
      date createdAt
    }
    CALL {
      ObjectId caller
      ObjectId callee
      string kind "audio | video"
      string status "ringing | ongoing | ended | missed | declined | busy"
      date startedAt
      date endedAt
    }
```

Indexes, each tied to a query (chats, messages and notifications are planned; the rest are built):

| Collection        | Index                                                                                 | Serves                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| users             | `{ email: 1 }` unique, `{ username: 1 }` unique                                       | login, sign-up uniqueness, profile by username                                                                                      |
| users             | `{ searchTerms: 1 }` (multikey)                                                       | prefix search `^q` on any name word or username                                                                                     |
| users             | `{ friends: 1 }` (multikey)                                                           | "who has X as a friend" (account deletion cleanup)                                                                                  |
| users             | `{ unverifiedExpiresAt: 1 }` TTL                                                      | delete unverified sign-ups after 24 h                                                                                               |
| verificationcodes | `{ user: 1, purpose: 1 }` unique; `{ expiresAt: 1 }` TTL                              | one live code per purpose; cleanup                                                                                                  |
| refreshtokens     | `{ tokenHash: 1 }` unique; `{ expiresAt: 1 }` TTL                                     | refresh lookup; automatic cleanup                                                                                                   |
| friendrequests    | `{ from: 1, to: 1 }` unique; `{ to: 1, createdAt: -1 }`; `{ from: 1, createdAt: -1 }` | no duplicate requests; incoming list; outgoing list                                                                                 |
| posts             | `{ author: 1, createdAt: -1, _id: -1 }`                                               | feed (`author $in`, merged per author, no in-memory sort: [checked](../bench/results/2026-12-16-feed-query-plan.md)); profile posts |
| likes             | `{ post: 1, user: 1 }` unique; `{ user: 1 }`                                          | one like per user; "did I like these posts?"; account cleanup                                                                       |
| comments          | `{ post: 1, createdAt: 1, _id: 1 }`; `{ author: 1 }`                                  | comments under a post, oldest first; account cleanup                                                                                |
| stories           | `{ expiresAt: 1 }` TTL (`expireAfterSeconds: 21600`); `{ author: 1, expiresAt: 1 }`   | safety-net expiry; live stories of me and friends                                                                                   |
| chats             | `{ 'members.user': 1, lastMessageAt: -1 }`                                            | chat list sorted by activity                                                                                                        |
| messages          | `{ chat: 1, seq: -1 }` unique; `{ sender: 1, clientMessageId: 1 }` unique             | history + catch-up; idempotent sends                                                                                                |
| notifications     | `{ user: 1, createdAt: -1 }`                                                          | notification list                                                                                                                   |

### Friend request flow (built, M2; [ADR 0025](adr/0025-friendships-as-arrays.md))

```mermaid
stateDiagram-v2
    [*] --> Pending: A sends request to B
    Pending --> Friends: B accepts
    Pending --> [*]: B rejects / A cancels (document deleted)
    [*] --> Friends: A sends to B while B's request to A is pending (auto-accept)
    Friends --> [*]: either unfriends ($pull on both users)
```

### Image uploads (built, M2; [ADR 0013](adr/0013-cloudinary-media.md))

```mermaid
sequenceDiagram
    participant C as Client
    participant A as API
    participant CL as Cloudinary
    participant DB as MongoDB
    C->>A: PUT /api/users/me/avatar (multipart, ≤ 5 MB)
    A->>A: auth, per-user upload limit, multer (memory, size cap)
    A->>A: check magic bytes (JPEG/PNG/WebP)
    A->>CL: upload_stream (folder huddle/avatars)
    CL-->>A: public_id
    A->>DB: save avatarPublicId
    A->>CL: destroy old public_id (best effort)
    A-->>C: user with avatar URLs (transforms in the URL)
```

### Story lifecycle (built, M3; [ADR 0027](adr/0027-story-expiry.md))

```mermaid
sequenceDiagram
    participant U as Author
    participant A as API
    participant DB as MongoDB
    participant CL as Cloudinary
    participant SW as Sweeper (every 10 min, each instance)
    U->>A: POST /api/stories (image)
    A->>CL: upload (huddle/stories)
    A->>DB: Story { expiresAt: now + 24 h }
    Note over A,DB: every read filters expiresAt > now, so expiry is exact
    SW->>DB: find expired; findOneAndDelete each (claim)
    SW->>CL: destroy image of each claimed story
    Note over DB: TTL index removes leftovers 6 h after expiry (safety net)
```

## 5. Auth flow (built, M1; [ADR 0010](adr/0010-jwt-auth.md), [ADR 0011](adr/0011-token-storage.md))

```mermaid
sequenceDiagram
    participant B as Browser
    participant V as Vercel (/api rewrite)
    participant A as API
    participant D as MongoDB
    B->>V: POST /api/auth/login {email, password}
    V->>A: forward
    A->>D: find user, verify argon2id hash
    A->>D: store SHA-256(refresh token), family, expiresAt
    A-->>B: 200 {accessToken} + Set-Cookie refresh (httpOnly, SameSite=Lax, Path=/api/auth)
    Note over B: access token kept in memory only
    B->>A: GET /api/... Authorization: Bearer <access>
    A-->>B: 401 when the access token has expired
    B->>A: POST /api/auth/refresh (cookie sent automatically)
    A->>D: find hash; reject if used (revoke family); mark used; store new one
    A-->>B: 200 {new accessToken} + new refresh cookie
    B->>A: retry original request
```

Sign-up and verification:

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API
    participant D as MongoDB
    participant M as Email provider
    B->>A: POST /api/auth/signup {name, username, email, password}
    A->>D: create user (emailVerified=false, unverifiedExpiresAt=+24h)
    A->>D: upsert code {HMAC(code), attempts:0, expiresAt:+10min}
    A->>M: send "123456 is your Huddle verification code"
    A-->>B: 201
    B->>A: POST /api/auth/verify-email {email, code}
    A->>D: findOneAndUpdate(attempts<5, not expired) $inc attempts
    A->>A: compare HMACs in constant time
    A->>D: delete code; set emailVerified, $unset unverifiedExpiresAt
    A-->>B: 200 {accessToken, user} + refresh cookie
```

Refresh-token states ([ADR 0010](adr/0010-jwt-auth.md), [ADR 0023](adr/0023-refresh-reuse-grace-window.md)):

```mermaid
stateDiagram-v2
    [*] --> Active: issued (login / rotation)
    Active --> Used: presented → new token issued
    Used --> Used: presented again within 10 s → another new token (two tabs)
    Used --> FamilyRevoked: presented after 10 s → REFRESH_REUSED
    Active --> Revoked: logout / logout-all / password change
    Active --> Expired: 7 days
    Revoked --> [*]
    Expired --> [*]: TTL index deletes it
    FamilyRevoked --> [*]
```

### In the browser (built, M4; [ADR 0028](adr/0028-client-session-and-cache-updates.md))

```mermaid
sequenceDiagram
    participant P as Page (3 queries)
    participant Q as baseQueryWithReauth
    participant R as refreshSession (one shared promise)
    participant A as API
    Note over P,A: Page load: SessionBootstrap calls refreshSession once (status 'checking' → 'authenticated' or 'anonymous')
    P->>Q: feed, suggestions, requests
    Q->>A: 3 requests with old token
    A-->>Q: 401, 401, 401
    Q->>R: refresh (first caller starts it)
    Q->>R: refresh (2nd and 3rd await the same promise)
    R->>A: POST /api/auth/refresh (one call)
    A-->>R: 200 new access token
    R-->>Q: done (token stored in the auth slice)
    Q->>A: 3 retries with new token
    A-->>P: 200, 200, 200
    Note over R: refresh fails → loggedOut → RequireAuth redirects to /login
```

## 6. Message delivery (planned, M5; [ADR 0021](adr/0021-message-delivery-guarantees.md))

```mermaid
sequenceDiagram
    participant S as Sender
    participant A as API (Socket.IO)
    participant D as MongoDB
    participant R as Recipient(s)
    S->>S: clientMessageId = uuid(); show as "sending"
    S->>A: message:send {chatId, clientMessageId, text}
    A->>A: validate (Zod), check membership
    A->>D: chats.findOneAndUpdate($inc lastSeq) → seq
    A->>D: messages.insert {chat, seq, sender, clientMessageId}
    Note over A,D: duplicate (sender, clientMessageId) → return the saved message
    A-->>S: ack {ok, message: {_id, seq, createdAt}}
    A->>R: message:new (room chat:<id>)
    R-->>A: message:delivered {chatId, seq}
    Note over S: no ack in time → resend with the SAME clientMessageId
```

## 7. WebRTC call setup (planned, M6; [ADR 0008](adr/0008-webrtc-p2p-video.md))

```mermaid
sequenceDiagram
    participant C as Caller
    participant A as API (signaling)
    participant E as Callee
    C->>A: call:invite {calleeId, kind}
    A->>E: call:incoming (all callee devices ring)
    E->>A: call:accept
    A->>C: call:accepted
    C->>C: getUserMedia, createOffer, setLocalDescription
    C->>A: call:offer {sdp}
    A->>E: call:offer
    E->>E: setRemoteDescription, getUserMedia, createAnswer
    E->>A: call:answer {sdp}
    A->>C: call:answer
    par trickle ICE
      C->>A: call:ice-candidate
      A->>E: call:ice-candidate
    and
      E->>A: call:ice-candidate
      A->>C: call:ice-candidate
    end
    C-->>E: media flows peer to peer (or via TURN relay)
```

## 8. Scaling across instances (planned, M7; [ADR 0007](adr/0007-redis-adapter-scaling.md))

```mermaid
flowchart LR
    UA[User A] --> LB[Nginx load balancer<br/>sticky by IP]
    UB[User B] --> LB
    LB --> I1[API instance 1<br/>A's socket]
    LB --> I2[API instance 2<br/>B's socket]
    I1 -- "PUBLISH room event" --> RD[(Redis pub/sub)]
    RD -- "deliver to subscribers" --> I2
    I2 -- "message:new" --> UB
```

## 9. Repository map

| Path      | Contents                                                                  |
| --------- | ------------------------------------------------------------------------- |
| `server/` | Express + Socket.IO API (TypeScript)                                      |
| `client/` | React + Vite frontend (TypeScript)                                        |
| `bench/`  | load-test and measurement scripts; `bench/results/` holds raw results     |
| `deploy/` | Dockerfile, scaled Compose file, Nginx config                             |
| `docs/`   | this file, API and socket references, ADRs, security, benchmarks, runbook |
