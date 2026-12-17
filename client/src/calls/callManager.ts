import { api } from '../api/api';
import { callsApi } from '../api/callsApi';
import type { CallEndReason, CallKind, CallRecord, SignalData, UserSummary } from '../api/types';
import type { AppStore } from '../app/store';
import { callCleared, callStarted, callUpdated } from '../features/call/callSlice';
import type { HuddleSocket } from '../realtime/realtime';

/** Everything that touches the browser's media and network, so tests can pass fakes. */
export interface CallDeps {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createPeerConnection: (config: RTCConfiguration) => RTCPeerConnection;
  fetchIceServers: () => Promise<RTCIceServer[]>;
  /** 'relay' forces every call through TURN (used to test the relay path). */
  iceTransportPolicy?: RTCIceTransportPolicy;
  /** How long "Call ended" stays on screen. */
  endedDisplayMs?: number;
}

export interface CallMedia {
  local: MediaStream | null;
  remote: MediaStream | null;
}

const ACK_TIMEOUT_MS = 10_000;

function browserDeps(store: AppStore): CallDeps {
  return {
    getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
    createPeerConnection: (config) => new RTCPeerConnection(config),
    async fetchIceServers() {
      const result = await store.dispatch(
        callsApi.endpoints.getIceServers.initiate(undefined, {
          forceRefetch: true,
          subscribe: false,
        }),
      );
      // Without the list, a call can still connect on the same network (host candidates).
      return result.data?.iceServers ?? [];
    },
    iceTransportPolicy: import.meta.env.VITE_ICE_TRANSPORT_POLICY === 'relay' ? 'relay' : 'all',
  };
}

function endedText(reason: CallEndReason, direction: 'outgoing' | 'incoming'): string {
  switch (reason) {
    case 'declined':
      return direction === 'outgoing' ? 'Call declined' : 'Call ended';
    case 'cancelled':
      return direction === 'incoming' ? 'Missed call' : 'Call cancelled';
    case 'timeout':
      return direction === 'outgoing' ? 'No answer' : 'Missed call';
    case 'disconnected':
      return 'Call ended: connection lost';
    default:
      return 'Call ended';
  }
}

/**
 * One 1:1 call at a time, driven by Socket.IO signaling (ADR 0008, ADR 0030).
 *
 * Hostel analogy: WebRTC is talking through the windows, directly from room to room. The warden
 * (our server) only carries the notes needed to find each other's window: the SDP offer and
 * answer ("this is what I can send and receive") and ICE candidates ("you can reach my window
 * here"). STUN tells each side what its window looks like from the street; TURN is the warden
 * passing the voices through by hand when the windows can't see each other.
 *
 *   caller                       server                       callee
 *   getUserMedia, invite ───────▶          ──── call:incoming ▶ rings
 *                                          ◀─── call:accept ─── getUserMedia, new peer
 *   new peer, createOffer ◀── call:accepted
 *   ── signal offer ───────────────────────────────────────────▶ setRemote, createAnswer
 *   setRemote ◀──────────────────────────────────── signal answer
 *   ◀────────────── ICE candidates both ways (trickle) ──────────▶
 *   ════════════════ media, browser to browser (or via TURN) ═══════════
 */
export function createCallManager(
  store: AppStore,
  socket: HuddleSocket,
  overrides: Partial<CallDeps> = {},
) {
  const deps: CallDeps = { ...browserDeps(store), ...overrides };
  const { dispatch, getState } = store;
  const current = () => getState().call.current;

  let pc: RTCPeerConnection | null = null;
  let media: CallMedia = { local: null, remote: null };
  /** Remote ICE candidates that arrived before the remote description (they can't be added yet). */
  let pendingCandidates: RTCIceCandidateInit[] = [];
  /** call:accepted for our call arrived before the invite's ack told us the call id. */
  let earlyAccept: string | null = null;
  let clearTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Each call gets a fresh token. Async steps (asking for the camera, fetching ICE servers)
   * check it after every await: if the call ended meanwhile, they stop and clean up instead of
   * reviving a call the user already hung up.
   */
  let session: object | null = null;
  const listeners = new Set<() => void>();

  function setMedia(next: Partial<CallMedia>) {
    media = { ...media, ...next };
    listeners.forEach((l) => l());
  }

  function cleanup() {
    session = null;
    pendingCandidates = [];
    earlyAccept = null;
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      pc = null;
    }
    // Stopping the tracks turns the camera light off.
    media.local?.getTracks().forEach((t) => t.stop());
    setMedia({ local: null, remote: null });
  }

  /** Show why the call ended for a moment, then clear it. */
  function end(message: string) {
    cleanup();
    if (!current()) return;
    dispatch(callUpdated({ phase: 'ended', endedMessage: message }));
    dispatch(api.util.invalidateTags(['Calls']));
    clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      if (current()?.phase === 'ended') dispatch(callCleared());
    }, deps.endedDisplayMs ?? 2500);
  }

  function sendSignal(data: SignalData) {
    const id = current()?.id;
    if (id) socket.emit('call:signal', { callId: id, data });
  }

  async function getMedia(kind: CallKind) {
    return deps.getUserMedia({
      audio: true,
      video: kind === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
    });
  }

  /** Create the peer connection with our tracks. Returns false if the call ended meanwhile. */
  async function createPeer(token: object): Promise<boolean> {
    const iceServers = await deps.fetchIceServers();
    if (session !== token) return false;
    const peer = deps.createPeerConnection({
      iceServers,
      iceTransportPolicy: deps.iceTransportPolicy ?? 'all',
    });
    pc = peer;
    const local = media.local;
    local?.getTracks().forEach((track) => peer.addTrack(track, local));
    // Trickle ICE: send each possible path as soon as it is found, instead of waiting for all.
    peer.onicecandidate = (e) => {
      if (e.candidate) sendSignal({ type: 'candidate', candidate: e.candidate.toJSON() });
    };
    peer.ontrack = (e) => {
      setMedia({ remote: e.streams[0] ?? new MediaStream([e.track]) });
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'connected' && current()?.phase !== 'connected') {
        dispatch(callUpdated({ phase: 'connected', connectedAt: new Date().toISOString() }));
      }
      // No network path worked (not even TURN): give up rather than hang forever.
      if (peer.connectionState === 'failed') manager.hangup('Call failed: could not connect');
    };
    return true;
  }

  async function addRemoteDescription(description: RTCSessionDescriptionInit) {
    if (!pc) return;
    await pc.setRemoteDescription(description);
    for (const candidate of pendingCandidates) await pc.addIceCandidate(candidate);
    pendingCandidates = [];
  }

  // ---- server → client ----------------------------------------------------------------------

  async function onAccepted(callId: string) {
    const call = current();
    if (call?.id === null && call.direction === 'outgoing') {
      earlyAccept = callId;
      return;
    }
    const token = session;
    if (!call || call.id !== callId || !token) return;
    dispatch(callUpdated({ phase: 'connecting' }));
    if (!(await createPeer(token)) || !pc) return;
    // The caller makes the offer: "here is what I can send and receive".
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (session === token) sendSignal({ type: 'offer', sdp: offer.sdp ?? '' });
  }

  async function onSignal(callId: string, data: SignalData) {
    if (current()?.id !== callId || !pc) return;
    if (data.type === 'candidate') {
      // A candidate can only be added once the other side's description is known.
      if (pc.remoteDescription) await pc.addIceCandidate(data.candidate);
      else pendingCandidates.push(data.candidate);
    } else if (data.type === 'offer') {
      // Callee: "here is what I can do", then answer with what we agree on.
      await addRemoteDescription({ type: 'offer', sdp: data.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendSignal({ type: 'answer', sdp: answer.sdp ?? '' });
    } else {
      await addRemoteDescription({ type: 'answer', sdp: data.sdp });
    }
  }

  function onIncoming(call: CallRecord) {
    const existing = current();
    // Already in a call (the server normally answers "busy" before ringing us).
    if (existing && existing.phase !== 'ended') return;
    clearTimeout(clearTimer);
    dispatch(
      callStarted({
        id: call.id,
        kind: call.kind,
        direction: 'incoming',
        peer: call.peer,
        phase: 'ringing',
        muted: false,
        cameraOff: false,
      }),
    );
  }

  function onEnded(callId: string, reason: CallEndReason) {
    const call = current();
    if (!call || call.id !== callId || call.phase === 'ended') return;
    if (reason === 'answered_elsewhere') {
      // Picked up on another of my devices: just stop ringing here.
      cleanup();
      dispatch(callCleared());
      return;
    }
    end(endedText(reason, call.direction));
  }

  const report = (err: unknown) => {
    console.error('Call setup failed', err);
    if (current() && current()?.phase !== 'ended') manager.hangup('Call failed');
  };

  socket.on('call:incoming', onIncoming);
  socket.on('call:accepted', ({ callId }) => void onAccepted(callId).catch(report));
  socket.on('call:signal', ({ callId, data }) => void onSignal(callId, data).catch(report));
  socket.on('call:ended', ({ callId, reason }) => onEnded(callId, reason));
  // The socket reconnected: the server ended any call the old connection was in (ADR 0030).
  socket.on('connect', () => {
    const call = current();
    if (call && call.id && call.phase !== 'ended') end('Call ended: connection lost');
  });

  // ---- user actions -------------------------------------------------------------------------

  const manager = {
    /** Call a friend. */
    async start(peer: UserSummary, kind: CallKind) {
      const existing = current();
      if (existing && existing.phase !== 'ended') return;
      clearTimeout(clearTimer);
      const token = {};
      session = token;
      dispatch(
        callStarted({
          id: null,
          kind,
          direction: 'outgoing',
          peer,
          phase: 'ringing',
          muted: false,
          cameraOff: false,
        }),
      );
      try {
        // Ask for the camera/microphone first: the permission prompt shows while it rings.
        const local = await getMedia(kind);
        if (session !== token) {
          local.getTracks().forEach((t) => t.stop());
          return;
        }
        setMedia({ local });
      } catch {
        end('Camera or microphone not available');
        return;
      }
      let res;
      try {
        res = await socket
          .timeout(ACK_TIMEOUT_MS)
          .emitWithAck('call:invite', { calleeId: peer.id, kind });
      } catch {
        end('Could not reach the server');
        return;
      }
      if (session !== token) {
        // Hung up while the invite was in flight.
        if (res.ok) socket.emit('call:hangup', { callId: res.call.id });
        return;
      }
      if (!res.ok) {
        end(res.error.message);
        return;
      }
      dispatch(callUpdated({ id: res.call.id }));
      if (earlyAccept === res.call.id) {
        earlyAccept = null;
        await onAccepted(res.call.id).catch(report);
      }
    },

    /** Answer the ringing call on this device. */
    async accept() {
      const call = current();
      if (!call?.id || call.direction !== 'incoming' || call.phase !== 'ringing') return;
      const callId = call.id;
      const token = {};
      session = token;
      dispatch(callUpdated({ phase: 'connecting' }));
      try {
        const local = await getMedia(call.kind);
        if (session !== token) {
          local.getTracks().forEach((t) => t.stop());
          return;
        }
        setMedia({ local });
      } catch {
        socket.emit('call:decline', { callId });
        end('Camera or microphone not available');
        return;
      }
      // Ready to receive the offer BEFORE telling the caller to send it.
      if (!(await createPeer(token))) return;
      try {
        const res = await socket.timeout(ACK_TIMEOUT_MS).emitWithAck('call:accept', { callId });
        if (!res.ok) end(res.error.message);
      } catch {
        end('Could not reach the server');
      }
    },

    decline() {
      const call = current();
      if (!call?.id || call.phase !== 'ringing' || call.direction !== 'incoming') return;
      socket.emit('call:decline', { callId: call.id });
      cleanup();
      dispatch(callCleared());
      dispatch(api.util.invalidateTags(['Calls']));
    },

    /** Hang up (or cancel an outgoing call that is still ringing). */
    hangup(message?: string) {
      const call = current();
      if (!call || call.phase === 'ended') return;
      if (call.id) socket.emit('call:hangup', { callId: call.id });
      const cancelled = call.phase === 'ringing' && call.direction === 'outgoing';
      end(message ?? (cancelled ? 'Call cancelled' : 'Call ended'));
    },

    dismiss() {
      if (current()?.phase === 'ended') dispatch(callCleared());
    },

    toggleMute() {
      const call = current();
      if (!call || !media.local) return;
      const muted = !call.muted;
      media.local.getAudioTracks().forEach((t) => (t.enabled = !muted));
      dispatch(callUpdated({ muted }));
    },

    toggleCamera() {
      const call = current();
      if (!call || !media.local) return;
      const cameraOff = !call.cameraOff;
      // Disabling the track sends black frames: the connection stays up, nothing is renegotiated.
      media.local.getVideoTracks().forEach((t) => (t.enabled = !cameraOff));
      dispatch(callUpdated({ cameraOff }));
    },

    /** For useSyncExternalStore: the media streams change outside Redux. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getMedia: () => media,
  };

  return manager;
}

export type CallManager = ReturnType<typeof createCallManager>;
