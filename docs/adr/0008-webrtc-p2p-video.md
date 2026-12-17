# 0008. Peer-to-peer WebRTC with Socket.IO signaling for 1:1 calls

- Status: Accepted
- Date: 2026-12-16

## Context

Huddle needs 1:1 audio/video calls. Group calls are out of scope. Routing media through our own
server would be expensive in bandwidth, and free hosting tiers cannot carry video.

## Decision

Use the browser's **WebRTC APIs** (`RTCPeerConnection`, `getUserMedia`) for a direct
peer-to-peer media connection, with **Socket.IO as the signaling channel**:

1. Caller emits `call:invite`; callee's devices ring (`call:incoming`).
2. On accept, the caller creates an **SDP offer**, the callee answers with an **SDP answer**, both
   relayed by the server (`call:offer`, `call:answer`).
3. Both sides gather **ICE candidates** (possible network paths) and trickle them through the server
   (`call:ice-candidate`).
4. Media then flows browser to browser, encrypted (DTLS-SRTP), never through our API.

NAT traversal: **STUN** lets each browser learn its public address; **TURN** relays media when a
direct path is impossible (symmetric NATs, strict firewalls), see ADR 0009. TURN credentials are
short-lived and issued by our API, never hard-coded in the frontend.

## Alternatives considered

- **Hosted video SDK (Agora, Twilio Video, LiveKit Cloud, Daily).** Rejected: fastest to ship and
  most reliable, but it hides exactly what this project is meant to teach (SDP, ICE, NAT traversal),
  and free tiers have minute limits. A reasonable production choice for a company.
- **Self-hosted media server / SFU (mediasoup, LiveKit server, Janus).** Rejected: an SFU is the
  right design for group calls (each participant uploads once and the server forwards). For 1:1
  calls it only adds a server hop, bandwidth cost and infrastructure. Revisit if group calls are added.
- **A separate signaling server or WebSocket.** Rejected: the authenticated Socket.IO connection
  already exists and already knows which sockets belong to which user.

## Consequences

- Call quality depends on users' networks; we cannot fix bandwidth on the server.
- Without TURN, a share of calls between strict networks fail; with TURN, relayed calls cost relay bandwidth.
- Edge cases (busy, offline, declined, timeout, a network drop mid-call) are handled in our
  signaling state machine and tested with a two-browser Playwright test (M6).

## How I would explain this in an interview

"Media goes peer to peer over WebRTC; my server only relays the setup messages: the SDP offer and
answer and the ICE candidates, over the Socket.IO connection that's already authenticated. STUN
handles most NATs, TURN relays when a direct path is impossible. For group calls I would switch
to an SFU so each person uploads one stream instead of one per participant."

## Amendment (M6, 2026-12-17)

Built as decided, with one change: the three relay events sketched above (`call:offer`,
`call:answer`, `call:ice-candidate`) became a single `call:signal` event carrying
`{ type: 'offer' | 'answer', sdp }` or `{ type: 'candidate', candidate }`. Call state, per-socket
routing and failure handling are in [ADR 0030](0030-call-signaling.md). The two-browser
Playwright test exists (`e2e/calls.spec.ts`) and runs in CI.
