import { render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { App } from '../App';
import { makeStore } from '../app/store';
import { routes } from '../routes';
import { createRealtime } from '../realtime/realtime';
import { FakeSocket } from './fakeSocket';
import { createCallManager } from '../calls/callManager';
import { fakeCallDeps } from './fakeWebRTC';

/**
 * Render the whole app at a URL, with a fresh store. A memory router keeps the URL in memory
 * (no real browser history), so each test starts wherever it wants.
 */
export function renderApp(url = '/') {
  const store = makeStore();
  const router = createMemoryRouter(routes, { initialEntries: [url] });
  // The real realtime module with a fake socket: the test plays the server (test/fakeSocket.ts).
  const socket = new FakeSocket();
  const realtime = createRealtime(store, () => socket.asSocket());
  // Calls with fake camera and WebRTC objects (test/fakeWebRTC.ts).
  const webrtc = fakeCallDeps();
  const calls = createCallManager(store, socket.asSocket(), webrtc.deps);
  const utils = render(<App store={store} realtime={realtime} calls={calls} router={router} />);
  return { ...utils, store, router, socket, realtime, calls, webrtc };
}
