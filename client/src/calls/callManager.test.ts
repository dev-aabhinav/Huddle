import { beforeEach, describe, expect, it } from 'vitest';
import { makeStore } from '../app/store';
import type { CallRecord, UserSummary } from '../api/types';
import { FakeSocket } from '../test/fakeSocket';
import { fakeCallDeps } from '../test/fakeWebRTC';
import { createCallManager } from './callManager';

const asha: UserSummary = { id: 'u-asha', name: 'Asha Verma', username: 'asha', avatar: null };

function incoming(overrides: Partial<CallRecord> = {}): CallRecord {
  return {
    id: 'call-1',
    kind: 'video',
    status: 'ringing',
    direction: 'incoming',
    peer: asha,
    createdAt: new Date().toISOString(),
    answeredAt: null,
    endedAt: null,
    ...overrides,
  };
}

/** Let pending promises (awaits inside the manager) run. */
const flush = () => new Promise((r) => setTimeout(r, 0));

let store: ReturnType<typeof makeStore>;
let socket: FakeSocket;
let webrtc: ReturnType<typeof fakeCallDeps>;
let calls: ReturnType<typeof createCallManager>;
const call = () => store.getState().call.current;

beforeEach(() => {
  store = makeStore();
  socket = new FakeSocket();
  socket.connected = true;
  webrtc = fakeCallDeps();
  calls = createCallManager(store, socket.asSocket(), webrtc.deps);
  socket.respond = (event) =>
    event === 'call:invite'
      ? { ok: true, call: incoming({ direction: 'outgoing' }) }
      : { ok: true };
});

describe('calling someone', () => {
  it('asks for camera and mic, invites, and makes the offer only once they answer', async () => {
    await calls.start(asha, 'video');
    expect(webrtc.constraints[0]).toMatchObject({ audio: true, video: expect.any(Object) });
    expect(socket.sent('call:invite')).toEqual([{ calleeId: 'u-asha', kind: 'video' }]);
    expect(call()).toMatchObject({ id: 'call-1', phase: 'ringing', direction: 'outgoing' });
    expect(webrtc.peers).toHaveLength(0); // no WebRTC until answered

    socket.serverEmit('call:accepted', { callId: 'call-1' });
    await flush();
    const pc = webrtc.peers[0]!;
    expect(pc.config.iceServers).toEqual([{ urls: ['stun:stun.example.com'] }]);
    expect(pc.added.map((t) => t.kind)).toEqual(['audio', 'video']);
    expect(socket.sent('call:signal')).toEqual([
      { callId: 'call-1', data: { type: 'offer', sdp: 'fake-offer-sdp' } },
    ]);
    expect(call()?.phase).toBe('connecting');

    // Their answer arrives; then the connection comes up.
    socket.serverEmit('call:signal', {
      callId: 'call-1',
      data: { type: 'answer', sdp: 'their-answer' },
    });
    await flush();
    expect(pc.remoteDescription).toEqual({ type: 'answer', sdp: 'their-answer' });
    pc.setConnectionState('connected');
    expect(call()?.phase).toBe('connected');
    expect(call()?.connectedAt).toBeDefined();
  });

  it('holds ICE candidates that arrive before the answer, then adds them in order', async () => {
    await calls.start(asha, 'audio');
    socket.serverEmit('call:accepted', { callId: 'call-1' });
    await flush();
    const pc = webrtc.peers[0]!;
    const c1 = { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 };
    const c2 = { candidate: 'candidate:2', sdpMid: '0', sdpMLineIndex: 0 };
    socket.serverEmit('call:signal', {
      callId: 'call-1',
      data: { type: 'candidate', candidate: c1 },
    });
    socket.serverEmit('call:signal', {
      callId: 'call-1',
      data: { type: 'candidate', candidate: c2 },
    });
    await flush();
    expect(pc.candidates).toEqual([]); // can't be added yet: no remote description
    socket.serverEmit('call:signal', { callId: 'call-1', data: { type: 'answer', sdp: 'a' } });
    await flush();
    expect(pc.candidates).toEqual([c1, c2]);

    // My own candidates are sent as they are found (trickle ICE).
    pc.emitCandidate({ candidate: 'candidate:mine', sdpMid: '0', sdpMLineIndex: 0 });
    expect(socket.sent('call:signal').at(-1)).toEqual({
      callId: 'call-1',
      data: {
        type: 'candidate',
        candidate: { candidate: 'candidate:mine', sdpMid: '0', sdpMLineIndex: 0 },
      },
    });
  });

  it('a refused invite (busy, offline) ends with the server’s reason and frees the camera', async () => {
    socket.respond = () => ({
      ok: false,
      error: { code: 'BUSY', message: 'They are on another call' },
    });
    await calls.start(asha, 'video');
    expect(call()).toMatchObject({ phase: 'ended', endedMessage: 'They are on another call' });
    expect(webrtc.streams[0]!.tracks.every((t) => t.stopped)).toBe(true);
  });

  it('a blocked camera ends the call before anyone is rung', async () => {
    webrtc.failMedia();
    await calls.start(asha, 'video');
    expect(call()).toMatchObject({
      phase: 'ended',
      endedMessage: 'Camera or microphone not available',
    });
    expect(socket.sent('call:invite')).toEqual([]);
  });

  it('cancelling while it rings tells the server and shows "Call cancelled"', async () => {
    await calls.start(asha, 'video');
    calls.hangup();
    expect(socket.sent('call:hangup')).toEqual([{ callId: 'call-1' }]);
    expect(call()).toMatchObject({ phase: 'ended', endedMessage: 'Call cancelled' });
  });
});

describe('being called', () => {
  it('rings, then on Accept gets media and a peer ready BEFORE accepting, and answers the offer', async () => {
    socket.serverEmit('call:incoming', incoming());
    expect(call()).toMatchObject({ phase: 'ringing', direction: 'incoming', peer: asha });

    // The caller sends its offer the moment we accept, so our peer must already exist then.
    let peersWhenAccepting = -1;
    socket.respond = (event) => {
      if (event === 'call:accept') peersWhenAccepting = webrtc.peers.length;
      return { ok: true };
    };
    await calls.accept();
    expect(peersWhenAccepting).toBe(1);
    expect(socket.sent('call:accept')).toEqual([{ callId: 'call-1' }]);

    socket.serverEmit('call:signal', {
      callId: 'call-1',
      data: { type: 'offer', sdp: 'their-offer' },
    });
    await flush();
    expect(webrtc.peers[0]!.remoteDescription).toEqual({ type: 'offer', sdp: 'their-offer' });
    expect(socket.sent('call:signal')).toEqual([
      { callId: 'call-1', data: { type: 'answer', sdp: 'fake-answer-sdp' } },
    ]);
  });

  it('declining clears the call; answering on another device just stops the ringing', async () => {
    socket.serverEmit('call:incoming', incoming());
    calls.decline();
    expect(socket.sent('call:decline')).toEqual([{ callId: 'call-1' }]);
    expect(call()).toBeNull();

    socket.serverEmit('call:incoming', incoming({ id: 'call-2' }));
    socket.serverEmit('call:ended', {
      callId: 'call-2',
      status: 'ongoing',
      reason: 'answered_elsewhere',
    });
    expect(call()).toBeNull();
  });

  it('ignores a second incoming call while already in one', async () => {
    socket.serverEmit('call:incoming', incoming());
    socket.serverEmit('call:incoming', incoming({ id: 'call-2' }));
    expect(call()?.id).toBe('call-1');
  });
});

describe('during a call', () => {
  async function connected() {
    socket.serverEmit('call:incoming', incoming());
    await calls.accept();
    webrtc.peers[0]!.setConnectionState('connected');
  }

  it('mute and camera off disable the tracks without renegotiating', async () => {
    await connected();
    const [audio, video] = webrtc.streams[0]!.tracks;
    calls.toggleMute();
    calls.toggleCamera();
    expect(audio!.enabled).toBe(false);
    expect(video!.enabled).toBe(false);
    expect(call()).toMatchObject({ muted: true, cameraOff: true });
    calls.toggleMute();
    expect(audio!.enabled).toBe(true);
  });

  it('the other side hanging up closes the connection and turns the camera off', async () => {
    await connected();
    socket.serverEmit('call:ended', { callId: 'call-1', status: 'ended', reason: 'hangup' });
    expect(webrtc.peers[0]!.closed).toBe(true);
    expect(webrtc.streams[0]!.tracks.every((t) => t.stopped)).toBe(true);
    expect(call()).toMatchObject({ phase: 'ended', endedMessage: 'Call ended' });
    await new Promise((r) => setTimeout(r, 80)); // endedDisplayMs is 50 in the fakes
    expect(call()).toBeNull();
  });

  it('the remote stream becomes available to the UI', async () => {
    await connected();
    const seen: unknown[] = [];
    calls.subscribe(() => seen.push(calls.getMedia().remote));
    const remote = webrtc.streams[0]!; // any stream object will do
    webrtc.peers[0]!.emitTrack(remote);
    expect(seen).toEqual([remote]);
  });

  it('a failed connection hangs up; a socket reconnect ends the call locally', async () => {
    await connected();
    webrtc.peers[0]!.setConnectionState('failed');
    expect(socket.sent('call:hangup')).toEqual([{ callId: 'call-1' }]);
    expect(call()?.endedMessage).toBe('Call failed: could not connect');

    await new Promise((r) => setTimeout(r, 80));
    await connected();
    socket.serverEmit('connect');
    expect(call()?.endedMessage).toBe('Call ended: connection lost');
  });
});
