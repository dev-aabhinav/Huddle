/**
 * Stand-ins for the browser's camera and WebRTC objects in tests (jsdom has neither). They
 * record what the call manager does with them, and let the test play the network:
 * `emitCandidate`, `emitTrack`, `setConnectionState`.
 */
export class FakeTrack {
  enabled = true;
  stopped = false;
  constructor(public kind: 'audio' | 'video') {}
  stop() {
    this.stopped = true;
  }
}

export class FakeStream {
  constructor(public tracks: FakeTrack[]) {}
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
}

export class FakePeerConnection {
  added: FakeTrack[] = [];
  local: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  candidates: RTCIceCandidateInit[] = [];
  closed = false;
  connectionState: RTCPeerConnectionState = 'new';
  onicecandidate: ((e: { candidate: { toJSON(): RTCIceCandidateInit } | null }) => void) | null =
    null;
  ontrack: ((e: { streams: unknown[]; track: unknown }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;

  constructor(public config: RTCConfiguration) {}

  addTrack(track: FakeTrack) {
    this.added.push(track);
  }
  async createOffer() {
    return { type: 'offer' as const, sdp: 'fake-offer-sdp' };
  }
  async createAnswer() {
    return { type: 'answer' as const, sdp: 'fake-answer-sdp' };
  }
  async setLocalDescription(d: RTCSessionDescriptionInit) {
    this.local = d;
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = d;
  }
  async addIceCandidate(c: RTCIceCandidateInit) {
    this.candidates.push(c);
  }
  close() {
    this.closed = true;
  }

  // ---- the test plays the network ----
  emitCandidate(candidate: RTCIceCandidateInit) {
    this.onicecandidate?.({ candidate: { toJSON: () => candidate } });
  }
  emitTrack(stream: FakeStream) {
    this.ontrack?.({ streams: [stream], track: stream.tracks[0] });
  }
  setConnectionState(state: RTCPeerConnectionState) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

/** Fake versions of the call manager's browser dependencies, plus what they created. */
export function fakeCallDeps() {
  const peers: FakePeerConnection[] = [];
  const streams: FakeStream[] = [];
  const constraints: MediaStreamConstraints[] = [];
  let mediaError: Error | null = null;
  return {
    peers,
    streams,
    constraints,
    /** Make the next getUserMedia fail, like a user blocking the camera. */
    failMedia(err = new Error('NotAllowedError')) {
      mediaError = err;
    },
    deps: {
      async getUserMedia(c: MediaStreamConstraints) {
        constraints.push(c);
        if (mediaError) throw mediaError;
        const tracks = [new FakeTrack('audio'), ...(c.video ? [new FakeTrack('video')] : [])];
        const stream = new FakeStream(tracks);
        streams.push(stream);
        return stream as unknown as MediaStream;
      },
      createPeerConnection(config: RTCConfiguration) {
        const pc = new FakePeerConnection(config);
        peers.push(pc);
        return pc as unknown as RTCPeerConnection;
      },
      fetchIceServers: async () => [{ urls: ['stun:stun.example.com'] }],
      endedDisplayMs: 50,
    },
  };
}
