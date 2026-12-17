# 0030. Call signaling: call state in MongoDB, routed per socket

- Status: Accepted
- Date: 2026-12-17

## Context

[ADR 0008](0008-webrtc-p2p-video.md) chose peer-to-peer WebRTC with Socket.IO as the signaling
channel. Building it raised questions that ADR did not answer:

- **Where does the call's state live?** Several things can happen at the same moment: the callee
  accepts as the caller cancels, two tabs of the callee both press Accept, the ring timer fires as
  someone answers. Exactly one of them must win.
- **Who receives the signaling messages?** A user can have several tabs open. All of them should
  ring, but the SDP offer, the answer and the ICE candidates belong to exactly one tab on each
  side: the tab that holds the `RTCPeerConnection`.
- **What happens when things break?** A tab closes, a laptop sleeps, or a whole API instance
  crashes in the middle of a call. With M7 there will be two instances, so the answer must not
  depend on in-memory state.
- **Sessions.** The socket is closed when its 15-minute access token expires
  ([ADR 0029](0029-socket-auth-and-presence.md)). For chat that costs a reconnect of a few
  milliseconds; for a call it would cut the call.

## Decision

1. **The call document in MongoDB is the source of truth.** Statuses: `ringing`, `ongoing`,
   `ended`, `missed`, `declined`, `busy`. Every transition is a single `findOneAndUpdate` whose
   filter includes the status it starts from (`{ _id, status: 'ringing' }` → `ongoing`). Two
   competing transitions can't both match, so the first one wins and the second gets
   `CALL_NOT_RINGING` or does nothing.
2. **Calls are bound to sockets.** The call stores `callerSocket` (the tab that invited) and
   `calleeSocket` (the tab that accepted). `call:incoming` goes to all the callee's tabs; after
   that, `call:accepted` and every `call:signal` go to one socket only. The server accepts a
   `call:signal` only from one of those two sockets, while the call is `ongoing`, and forwards it
   only to the other one.
3. **One signaling event.** `call:signal` with `{ type: 'offer' | 'answer', sdp }` or
   `{ type: 'candidate', candidate }`, instead of three events (`call:offer`, `call:answer`,
   `call:ice-candidate`) as ADR 0008 sketched. The server does the same thing with all three
   (check, forward), so one event means one handler, one rate limit and one schema. The payload is
   size-capped and validated; the server never parses SDP.
4. **A disconnect ends the call.** When either socket of a call disconnects, the call ends
   (`ended`, or `missed` if it was still ringing). The client treats a reconnect of its own socket
   as the end of its call. No attempt to resume calls across reconnects.
5. **Liveness check instead of trusting the database blindly.** If an instance crashes, its
   disconnect handlers never run and its calls stay `ringing`/`ongoing`. Before deciding that
   someone is busy, the server checks that the call's sockets are still connected
   (`io.in(socketId).fetchSockets()`, which asks every instance once the Redis adapter is in) and
   finishes stale calls on the way.
6. **Ring timeout** of 30 seconds, as a timer on the instance that created the call. If that
   instance dies, the liveness check (a ringing call is also stale after 40 seconds) cleans up.
7. **Who may call:** only friends, only one live call per person. Calling someone who is busy
   or offline does not ring; the attempt is still stored (`busy`/`missed`) and the callee gets a
   `call_missed` notification, like a missed call on a phone.
8. **`auth:refresh`.** The client refreshes its session about 60 seconds before the access token
   expires and sends the new token over the open socket. The server verifies it (same user) and
   moves the expiry timer. The rule "a socket never outlives its token" stays true.

## Alternatives considered

- **Call state in memory (a `Map` on the server).** Rejected: simplest and fastest, but with two
  instances the caller and callee may be on different instances and neither has the whole
  picture, and a restart forgets every call. MongoDB is already there and the atomic update gives
  the race handling for free.
- **Call state in Redis.** Reasonable, and faster per operation. Rejected for now: Redis arrives
  in M7 as a message bus, not as a database, and call history must be stored anyway, so keeping
  the live state in the same document avoids two copies that can disagree.
- **Route signaling by user (`user:<id>` room).** Rejected: every tab of the user would receive
  the offer and the candidates, and two tabs could both try to answer. Per-socket routing makes
  "this tab is in the call" explicit.
- **Three signaling events.** Rejected: the server treats them identically; three handlers would
  be three places to forget a check.
- **Resume a call after a socket reconnect** (ICE restart). Rejected for now: possible, but it
  needs the server to move the call to the new socket and the client to renegotiate. A dropped
  call is a clear, testable outcome; this is a possible improvement.
- **Reconnect the socket with a new token instead of `auth:refresh`.** Rejected: a reconnect gets
  a new socket id, which by rule 4 ends the call.
- **Store ringing timers in the database** (a job queue). Rejected: more machinery for a 30-second
  timer; the liveness check already covers a lost timer.

## Consequences

- Every `call:signal` costs one indexed database read (find the call by id and socket). A call
  setup is a few dozen signals, so this is cheap, and it is what makes the "only between the two
  sockets" rule hold across instances.
- Two people calling each other at the same moment both see their call ring (each is still
  "free" when the other's invite is checked). Rare, and each side can still decline.
- A network blip on either side ends the call; the users call again.
- Graceful shutdown does not end calls explicitly: the sockets disconnect and the other side's
  liveness check or disconnect handler finishes them.
- Measured setup time, two browsers on one machine (loopback, so software overhead only): Accept
  → connected median 68 ms direct, 178 ms forced through TURN
  ([results](../../bench/results/2026-12-17-call-setup.md)).

## How I would explain this in an interview

"The call is a MongoDB document with a status, and every state change is one atomic
findOneAndUpdate that only matches from the expected status, so if the callee accepts just as the
caller hangs up, exactly one wins. The call also records the two socket ids that are actually in
it, so all your tabs ring but the offer, answer and ICE candidates only go between those two
sockets, and the server refuses signals from anyone else. If a socket drops, the call ends. If a
whole server crashes, the next 'are you busy?' check asks Socket.IO whether those sockets still
exist and cleans up stale calls. And so calls don't drop when the 15-minute token expires, the
client pushes a fresh token over the open socket."
