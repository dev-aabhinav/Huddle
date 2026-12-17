# Huddle architecture

> **Version 3 (M4).** Describes the target design. Each section says what is **built** and what is
> **planned** (with its milestone). Built so far: API skeleton, health checks, authentication,
> profiles, friends, media, feed, stories, the React web app, chat and real-time events (M5) and
> 1:1 voice/video calls (M6).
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
| Socket.IO server                    | chat, presence, receipts, notifications                               | **built (M5)**    |
| Call signaling                      | WebRTC offer/answer/ICE relay, call state, TURN credentials           | **built (M6)**    |
| Redis adapter + load balancer       | multi-instance fan-out                                                | planned (M7)      |

### Web app structure (built, M4, chat added in M5; [ADR 0016](adr/0016-frontend-stack.md), [ADR 0028](adr/0028-client-session-and-cache-updates.md))

```mermaid
flowchart TB
    main["main.tsx<br/>makeStore · createRealtime · applyTheme · createBrowserRouter"] --> App["App.tsx<br/>Provider + SessionBootstrap + RealtimeProvider + RouterProvider"]
    App --> Routes["routes.tsx"]
    Routes --> Guest["GuestOnly + AuthLayout<br/>/login /signup /forgot-password"]
    Routes --> Open["AuthLayout<br/>/verify /reset-password"]
    Routes --> Auth["RequireAuth + Layout<br/>/ /friends /search /u/:username /posts/:id /chats /notifications /settings"]
    Auth --> Pages["pages/*"] --> Components["components/*<br/>PostCard, Composer, Stories, chat/Conversation..."]
    Pages -- "useXQuery / useXMutation hooks" --> RTKQ
    subgraph Store["Redux store (app/store.ts)"]
      AuthSlice["auth slice<br/>status · accessToken · user"]
      ThemeSlice["theme slice"]
      ChatSlice["chat slice<br/>connection · presence · typing · outbox"]
      RTKQ["RTK Query cache 'api'<br/>authApi · usersApi · friendsApi · postsApi · storiesApi · chatsApi"]
    end
    RT["realtime/realtime.ts<br/>one Socket.IO client"] -- "patch cache on events" --> RTKQ
    RT --> ChatSlice
    RT <-- "Socket.IO (auth.token)" --> API
    RTKQ --> BQ["baseQueryWithReauth<br/>adds Bearer token · refreshes once on 401"]
    BQ -- "fetch /api/... (credentials: include)" --> API[(Huddle API)]
    ThemeSlice -. "listener middleware" .-> HTML["&lt;html class='dark'&gt; + localStorage"]
```

| Piece                              | What it does                                                                                                                                                                                          |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client/src/api/*`                 | one `createApi` with endpoints injected per feature; tags (`Feed`, `Friends`, `Profile`...) say what to refetch after a write                                                                         |
| `client/src/features/*`            | plain Redux slices: `auth` (session), `theme`, and `chat` (connection state, presence, who is typing, unsent messages)                                                                                |
| `client/src/realtime/*`            | the socket client: connects when logged in, patches the RTK Query cache on events, outbox with retries, catch-up on reconnect                                                                         |
| `client/src/components/guards.tsx` | `RequireAuth` shows a spinner while the session is checked, then redirects anonymous users to `/login` with the page they wanted                                                                      |
| Infinite lists                     | feed, comments, friends, search and profile posts use RTK Query infinite queries driven by the API's `nextCursor`                                                                                     |
| Dark mode                          | an inline script in `index.html` sets the class before React loads (no light flash); the theme slice keeps it in sync                                                                                 |
| Tests                              | Vitest + Testing Library + user-event; Mock Service Worker answers `/api/*` at the network level; a fake socket stands in for Socket.IO                                                               |
| Bundle size                        | one JavaScript bundle; since M5 the build warns it is over 500 kB minified (M5: 519 kB, 161 kB gzipped; M6: 532 kB, 165 kB gzipped, as printed by `vite build`). Splitting by route is planned for M9 |

## 2. Two communication layers

|                    | REST (`/api/...`)                                          | Socket.IO                                                                                                   |
| ------------------ | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Used for           | loading and changing data: profile, feed, history, uploads | things that _just happened_: new message, typing, presence, call signals                                    |
| Auth               | `Authorization: Bearer <access token>`                     | access token in the handshake `auth` field, checked on connect; the socket is closed when the token expires |
| Shape              | request → response                                         | events both ways, with acknowledgements                                                                     |
| After a disconnect | —                                                          | client re-fetches missed data through REST                                                                  |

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

## 4. Data model (built, M1–M6)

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
      string name "groups only, max 60"
      string directKey "sorted pair of ids, unique (direct only)"
      object[] members "user, lastDeliveredSeq, lastReadSeq, joinedAt; max 50"
      int lastSeq "atomic counter"
      object lastMessage "copy for the chat list preview"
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
      ObjectId user "recipient"
      string type "friend_request | friend_accepted | post_liked | post_commented"
      ObjectId actor
      ObjectId post
      bool read
      date createdAt "TTL 90 days"
    }
    CALL {
      ObjectId caller
      ObjectId callee
      ObjectId[] participants "caller and callee, for 'my calls'"
      string kind "audio | video"
      string status "ringing | ongoing | ended | missed | declined | busy"
      string callerSocket "the calling tab"
      string calleeSocket "the tab that answered"
      date answeredAt
      date endedAt
      date createdAt
    }
```

Indexes, each tied to a query:

| Collection        | Index                                                                                                             | Serves                                                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| users             | `{ email: 1 }` unique, `{ username: 1 }` unique                                                                   | login, sign-up uniqueness, profile by username                                                                                                    |
| users             | `{ searchTerms: 1 }` (multikey)                                                                                   | prefix search `^q` on any name word or username                                                                                                   |
| users             | `{ friends: 1 }` (multikey)                                                                                       | "who has X as a friend" (account deletion cleanup)                                                                                                |
| users             | `{ unverifiedExpiresAt: 1 }` TTL                                                                                  | delete unverified sign-ups after 24 h                                                                                                             |
| verificationcodes | `{ user: 1, purpose: 1 }` unique; `{ expiresAt: 1 }` TTL                                                          | one live code per purpose; cleanup                                                                                                                |
| refreshtokens     | `{ tokenHash: 1 }` unique; `{ expiresAt: 1 }` TTL                                                                 | refresh lookup; automatic cleanup                                                                                                                 |
| friendrequests    | `{ from: 1, to: 1 }` unique; `{ to: 1, createdAt: -1 }`; `{ from: 1, createdAt: -1 }`                             | no duplicate requests; incoming list; outgoing list                                                                                               |
| posts             | `{ author: 1, createdAt: -1, _id: -1 }`                                                                           | feed (`author $in`, merged per author, no in-memory sort: [checked](../bench/results/2026-12-16-feed-query-plan.md)); profile posts               |
| likes             | `{ post: 1, user: 1 }` unique; `{ user: 1 }`                                                                      | one like per user; "did I like these posts?"; account cleanup                                                                                     |
| comments          | `{ post: 1, createdAt: 1, _id: 1 }`; `{ author: 1 }`                                                              | comments under a post, oldest first; account cleanup                                                                                              |
| stories           | `{ expiresAt: 1 }` TTL (`expireAfterSeconds: 21600`); `{ author: 1, expiresAt: 1 }`                               | safety-net expiry; live stories of me and friends                                                                                                 |
| chats             | `{ 'members.user': 1, lastMessageAt: -1, _id: -1 }`; `{ directKey: 1 }` unique (partial)                          | my chats sorted by activity (cursor pagination); one direct chat per pair                                                                         |
| messages          | `{ chat: 1, seq: -1 }` unique; `{ sender: 1, clientMessageId: 1 }` unique                                         | history + catch-up; idempotent sends                                                                                                              |
| notifications     | `{ user: 1, createdAt: -1, _id: -1 }`; `{ user: 1, read: 1 }`; `{ createdAt: 1 }` TTL 90 d                        | notification list; unread count; cleanup                                                                                                          |
| notifications     | `{ user: 1, actor: 1, post: 1 }` unique, partial (`post_liked` only); `{ actor: 1 }`                              | one "liked your post" per person and post (like/unlike spam); account cleanup                                                                     |
| calls             | `{ participants: 1, createdAt: -1, _id: -1 }`                                                                     | call history, newest first (cursor pagination); account cleanup                                                                                   |
| calls             | partial, only `ringing`/`ongoing`: `{ participants: 1, status: 1 }`, `{ callerSocket: 1 }`, `{ calleeSocket: 1 }` | "is this person on a call?"; signal relay and disconnect lookups by socket. Partial: finished calls (almost all of them) are not in these indexes |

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

## 6. Chat and real-time events (built, M5; [ADR 0021](adr/0021-message-delivery-guarantees.md), [ADR 0029](adr/0029-socket-auth-and-presence.md))

Every event and payload: [SOCKET_EVENTS.md](SOCKET_EVENTS.md).

Hostel analogy: REST is the hostel office (you go and ask, it answers). Socket.IO is the intercom
in each room: the office can call you the moment something happens. Presence is the in/out board
at the gate, and the JWT in the handshake is the ID card you show before getting an intercom.

### Sending a message

```mermaid
sequenceDiagram
    participant S as Sender
    participant A as API (Socket.IO)
    participant D as MongoDB
    participant R as Recipient(s)
    S->>S: clientMessageId = uuid(); put in outbox, show "Sending…"
    S->>A: message:send {chatId, clientMessageId, text}
    A->>A: validate (Zod), rate limit (30 / 10 s, shared by all instances through Redis)
    A->>D: duplicate (sender, clientMessageId)? → return the stored message
    A->>D: chat (lean: type, members) → 404 if not a member
    A->>D: direct chat: users.findOne({_id: me, friends: them}) → NOT_FRIENDS, else my name/avatar
    A->>D: chats.findOneAndUpdate({_id, members.user: me}, $inc lastSeq) → seq
    A->>D: messages.insert {chat, seq, sender, clientMessageId, text}
    Note over A,D: duplicate-key race → return the stored message
    A->>D: one pipeline update: lastMessage preview (if newer) + my lastRead/DeliveredSeq ($max)
    A-->>S: ack {ok, message} (built from the saved document, not read back)
    A->>R: message:new (room chat:<id>, includes the sender's other tabs)
    R-->>A: message:delivered {chatId, seq}
    A->>S: receipt {userId, lastDeliveredSeq, lastReadSeq}
    Note over S: no ack in 5 s → resend with the SAME clientMessageId (3 attempts), then "Retry"
```

Membership is checked inside the `$inc` itself (the update's filter includes `members.user`), so
there is no gap between "is a member?" and "take a number". A failure after taking a number
leaves a gap in `seq`; nothing waits for missing numbers, so gaps are harmless.

Six database round trips per message. Before M7 it was nine: the hydrated chat document, a
separate friend check, two separate updates, and reading the new message back with a populate.
The load test found the API and MongoDB saturated. With six, the same two-instance stack went
from 500 to 1,000 messages/s with 0 errors ([results](../bench/results/2026-12-17-socket-load.md)).

### Reconnect catch-up (in the browser)

```mermaid
flowchart TD
    K[socket connects or reconnects] --> F0[flush outbox: resend unsent messages, same clientMessageId]
    K --> C["server: session:ready<br/>(socket is in its rooms; also sent after a Redis outage)"]
    C --> I[refetch chat list, notifications, friend lists]
    C --> L{for each chat with cached messages}
    L --> G["GET /api/chats/:id/messages?after=highest seq held"]
    G --> M[merge: dedupe by id and clientMessageId, sort by seq]
    M --> N{nextCursor?}
    N -- yes --> G
    C --> P[ask presence of chat partners: presence:get]
```

Catch-up waits for `session:ready`, not for `connect`. The server sends it after joining the
socket to its rooms. Starting on `connect` left a gap: a message stored after the catch-up query
but before the room join reached neither ([ADR 0031](adr/0031-running-several-instances.md)).

Messages live in the RTK Query cache (newest-first pages, like the REST response). Live events
patch the cache directly instead of refetching; the same helpers merge the socket ack, the
`message:new` broadcast and catch-up results, so a message is shown once whichever arrives first.

### Receipts and unread counts

Each member has two numbers per chat: `lastDeliveredSeq` and `lastReadSeq` ("everything up to N").
They only move forward (`$max`, and the filter skips no-op updates, so nothing is broadcast when
nothing changed). A chat looks the same to every member, so one `chat` object can be pushed to the
whole room; each client computes its unread count as `lastSeq − my lastReadSeq`. The sender's
newest message shows Sent / Delivered / Seen (groups: "Seen by N" / "Seen by everyone").

### Presence and typing

- A user is **online** while they have at least one socket open (count per user, so a second tab
  is not "coming online" and closing one of two tabs is not "offline"). With several instances
  the count lives in Redis, behind the same interface as the single-instance memory version
  (section 8).
- Online/offline is sent only to **friends**. Going offline stores `lastSeenAt` on the user.
- Typing is relayed, never stored: the server forwards it only if the socket is in the chat's
  room. The browser sends "stopped" after 3 seconds without a keystroke.

### Notifications

Friend requests, accepted requests, likes and comments create a notification (best effort: a
failure is logged and never fails the like or comment). It is stored, then pushed as
`notification:new`. Friend changes also push `friends:changed` to both people, which replaced the
web app's polling.

## 7. WebRTC calls (built, M6; [ADR 0008](adr/0008-webrtc-p2p-video.md), [ADR 0009](adr/0009-turn-provider.md), [ADR 0030](adr/0030-call-signaling.md))

Hostel analogy: the API is the warden. It carries the notes two rooms need to find each other's
windows (signaling), and keeps the register of who is on a call. The voices then go window to
window (peer to peer). STUN is asking someone outside what your window looks like from the
street; TURN is the warden passing the voices through by hand when the windows can't see each
other.

### Setting up a call

```mermaid
sequenceDiagram
    participant C as Caller tab
    participant A as API (signaling)
    participant E as Callee tab
    C->>C: getUserMedia (camera/mic)
    C->>A: call:invite {calleeId, kind}
    A->>A: friends? anyone already on a live call? callee online?
    A->>E: call:incoming (all callee tabs ring, 30 s timer starts)
    E->>E: getUserMedia
    E->>A: GET /api/calls/ice-servers
    E->>E: new RTCPeerConnection (ready for the offer)
    E->>A: call:accept
    A->>A: ringing → ongoing (atomic), remember this tab
    A->>C: call:accepted
    C->>A: GET /api/calls/ice-servers
    C->>C: new RTCPeerConnection, createOffer, setLocalDescription
    C->>A: call:signal {offer}
    A->>E: call:signal {offer}
    E->>E: setRemoteDescription, createAnswer, setLocalDescription
    E->>A: call:signal {answer}
    A->>C: call:signal {answer}
    par trickle ICE (as each candidate is found)
      C->>A: call:signal {candidate}
      A->>E: call:signal {candidate}
    and
      E->>A: call:signal {candidate}
      A->>C: call:signal {candidate}
    end
    C-->>E: audio/video directly (DTLS-SRTP), or through the TURN relay
```

The callee creates its `RTCPeerConnection` **before** sending `call:accept`, so the offer can never
arrive before there is anything to give it to. ICE candidates that arrive before the remote
description is set are buffered and added right after it.

### Call states

```mermaid
stateDiagram-v2
    [*] --> ringing: invite (callee online, nobody busy)
    [*] --> busy: invite, callee on a live call
    [*] --> missed: invite, callee offline
    ringing --> ongoing: callee accepts
    ringing --> declined: callee declines
    ringing --> missed: caller cancels / 30 s timeout / caller's tab disconnects
    ongoing --> ended: hang up / either tab disconnects
    ended --> [*]
    missed --> [*]
    declined --> [*]
    busy --> [*]
```

Each arrow is one `findOneAndUpdate` whose filter contains the status it starts from. If the
callee accepts at the same moment the caller cancels, only one update matches; the other finds
nothing and gets `CALL_NOT_RINGING` (or does nothing). Missed calls (any reason) create a
`call_missed` notification for the callee.

**Liveness.** A call is tied to two sockets. Normally a disconnect ends it. If a whole server
crashes, no disconnect handler runs and the call would stay `ongoing` forever, making both
people "busy". So before answering "is X on a call?", the server checks that the call's sockets
are still connected (`fetchSockets`, which also works across instances once the Redis adapter
is in, M7) and finishes stale calls on the way.

### In the browser

`client/src/calls/callManager.ts` is plain TypeScript, not a React component: it owns the
`RTCPeerConnection` and the camera/microphone streams, which can't go into Redux (not
serialisable). Redux (`callSlice`) holds what the screens draw: phase, peer, muted, camera off.
Components read the streams through `useSyncExternalStore`. The browser APIs are injected, so the
unit tests run the whole flow with fake peer connections, and the Playwright tests
(`e2e/calls.spec.ts`) run it in two real browsers.

**Keeping long calls alive.** The socket's access token lasts 15 minutes. Instead of
reconnecting (which would end the call), the client refreshes its session a minute before
expiry and sends the new token with `auth:refresh`.

**Measured** (two Chromium browsers on one machine, loopback network, 50 calls per mode): Accept
→ both connected, median 68 ms direct and 178 ms through the local TURN relay
([raw results](../bench/results/2026-12-17-call-setup.md)). Real networks will be slower; not
measured yet.

## 8. Scaling across instances (built, M7; [ADR 0007](adr/0007-redis-adapter-scaling.md), [ADR 0031](adr/0031-running-several-instances.md))

Hostel analogy: two hostel blocks, each with its own warden and intercom system. The gatekeeper
(Nginx) sends each arriving student to one of the blocks. The two intercom systems are wired
together (the Redis adapter), so an announcement for "room 12" is heard wherever room 12 is. The
in/out board (presence) and the "how many requests today" tally (rate limits) hang in a shared
corridor (Redis), not inside one block.

```mermaid
flowchart LR
    UA[User A] --> LB[Nginx<br/>polling: by client IP<br/>WebSocket: per connection]
    UB[User B] --> LB
    LB --> I1[api1<br/>A's socket]
    LB --> I2[api2<br/>B's socket]
    I1 -- "PUBLISH room event" --> RD[(Redis<br/>pub/sub, presence,<br/>rate-limit counters)]
    RD -- "deliver to subscribers" --> I2
    I2 -- "message:new" --> UB
    I1 --> DB[(MongoDB)]
    I2 --> DB
```

Without `REDIS_URL` the API runs as one instance, with everything in memory (local development,
the free production tier). With it, these move to Redis:

| What                                    | In memory (one instance)  | With Redis (any number of instances)                                    |
| --------------------------------------- | ------------------------- | ----------------------------------------------------------------------- |
| Room broadcasts, `fetchSockets`, joins  | default Socket.IO adapter | `@socket.io/redis-adapter`: every instance publishes, all deliver       |
| Presence (online count per user)        | `Map` of socket ids       | hash `huddle:presence:<user>` (socket → instance) + instance heartbeats |
| REST rate limits (login, codes, API...) | per process               | `rate-limit-redis` counters, shared                                     |
| Socket message limit (30 / 10 s / user) | per process               | Redis counter per user, shared                                          |
| Call signal limit (per socket)          | per process               | stays per process: a socket lives on one instance                       |

### Presence when an instance dies

An instance that crashes never runs its disconnect handlers, so its sockets would stay "online"
forever. Each instance refreshes a heartbeat key (`huddle:instance:<id>`, 15 s expiry, refreshed
every 5 s). Before counting a user's sockets, entries owned by an instance without a heartbeat
are deleted.

```mermaid
sequenceDiagram
    participant I1 as api1 (crashes)
    participant R as Redis
    participant I2 as api2
    I1->>R: HSET presence:alice sock1 api1
    I1->>R: SET instance:api1 (15 s), refreshed every 5 s
    Note over I1: crash: no disconnect handler, no more refreshes
    Note over R: instance:api1 expires after ≤ 15 s
    I2->>R: is alice online? HGETALL presence:alice → {sock1: api1}
    I2->>R: EXISTS instance:api1 → 0 (dead)
    I2->>R: HDEL presence:alice sock1 → alice is offline
```

### When Redis goes away

The load generator was run while Redis was killed ([drill results](../bench/results/2026-12-17-redis-outage.md)).

- **Before the fix:** both instances crashed. The adapter publishes broadcasts fire-and-forget, so
  every failed publish became an unhandled promise rejection, which ends a Node.js process.
- **Now, during the outage:**
  - the adapter's failed publishes are logged (throttled) and swallowed;
  - Redis commands fail at once instead of queueing;
  - rate limits fail open;
  - each instance keeps serving its own sockets: messages are stored and acked, and delivered to
    recipients on the same instance;
  - readiness reports `redis: down`, and new connections fail until Redis is back.
- **When Redis is back:** each instance writes its heartbeat, lists its open sockets in presence
  again (Redis may have restarted empty) and sends them `session:ready`. Clients then run their
  catch-up and fetch the cross-instance messages they missed live.

### The local two-instance stack

[`deploy/docker-compose.scale.yml`](../deploy/docker-compose.scale.yml) runs `api1`, `api2`, Nginx
(also serving the built web app), MongoDB and Redis. Nginx hashes Socket.IO long-polling requests
by client IP: the requests of one polling session must reach the same instance. It spreads WebSocket
connections per connection. How to run it: [`deploy/README.md`](../deploy/README.md).

Measured on one 4 vCPU machine with synthetic load-test traffic, everything on the same machine
([results](../bench/results/2026-12-17-socket-load.md)):

- 1,000 messages/s with 0 errors (p99 delivery 819.7 ms and 575.5 ms in two runs);
- 2,000 concurrent WebSockets at 1,000 messages/s, 0 errors.

Production starts with one instance ([ADR 0019](adr/0019-hosting.md)); the stack shows the design
works with several.

## 9. Repository map

| Path      | Contents                                                                  |
| --------- | ------------------------------------------------------------------------- |
| `server/` | Express + Socket.IO API (TypeScript)                                      |
| `client/` | React + Vite frontend (TypeScript)                                        |
| `bench/`  | load-test and measurement scripts; `bench/results/` holds raw results     |
| `deploy/` | Dockerfile, scaled Compose file, Nginx config                             |
| `docs/`   | this file, API and socket references, ADRs, security, benchmarks, runbook |
