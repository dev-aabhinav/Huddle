import { describe, expect, it } from 'vitest';
import { makeStore } from '../app/store';
import { tokenRefreshed } from '../features/auth/authSlice';
import { me } from '../test/server';
import { FakeSocket } from '../test/fakeSocket';
import { createRealtime, tokenExpiry } from './realtime';

/** An unsigned token with the given payload (the client only reads `exp`, it never verifies). */
function fakeJwt(payload: object): string {
  const b64 = (o: object) =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.signature`;
}

describe('keeping the socket’s token fresh', () => {
  it('reads the expiry from a token, and returns null for junk', () => {
    expect(tokenExpiry(fakeJwt({ sub: 'u1', exp: 1_800_000_000 }))).toBe(1_800_000_000_000);
    expect(tokenExpiry('not-a-token')).toBeNull();
    expect(tokenExpiry(fakeJwt({ sub: 'u1' }))).toBeNull();
  });

  it('hands every new access token to the open socket with auth:refresh', async () => {
    const store = makeStore();
    const socket = new FakeSocket();
    const realtime = createRealtime(store, () => socket.asSocket());
    const user = { ...me };
    store.dispatch(tokenRefreshed({ accessToken: 'first', user }));
    realtime.start();
    await new Promise((r) => setTimeout(r, 0)); // FakeSocket connects on a microtask
    expect(socket.sent('auth:refresh')).toEqual([]); // the handshake already used "first"

    store.dispatch(tokenRefreshed({ accessToken: 'second', user }));
    expect(socket.sent('auth:refresh')).toEqual([{ token: 'second' }]);
    // Same token again (any other state change): nothing sent.
    store.dispatch(tokenRefreshed({ accessToken: 'second', user }));
    expect(socket.sent('auth:refresh')).toHaveLength(1);
    realtime.stop();
  });
});
