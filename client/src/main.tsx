import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import './index.css';
import { App } from './App';
import { routes } from './routes';
import { makeStore } from './app/store';
import { applyTheme } from './features/theme/themeSlice';
import { createRealtime } from './realtime/realtime';
import { createCallManager } from './calls/callManager';

const store = makeStore();
applyTheme(store.getState().theme.theme);
const router = createBrowserRouter(routes);
// One socket for the whole tab, opened on login and closed on logout (RealtimeProvider).
const realtime = createRealtime(store);
// Calls use the same socket (signaling) and store (call state).
const calls = createCallManager(store, realtime.socket);

// StrictMode renders components twice in development to surface side-effect bugs early
// (for example an effect that subscribes to a socket without cleaning up). No effect in production.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App store={store} realtime={realtime} calls={calls} router={router} />
  </StrictMode>,
);
