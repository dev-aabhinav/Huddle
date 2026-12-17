import { useEffect } from 'react';
import { Provider } from 'react-redux';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { useAppDispatch } from './app/hooks';
import type { AppStore } from './app/store';
import { refreshSession } from './api/baseQuery';
import { routes } from './routes';
import { RealtimeProvider } from './realtime/RealtimeProvider';
import type { Realtime } from './realtime/realtime';
import { CallContext } from './calls/context';
import type { CallManager } from './calls/callManager';

/**
 * On start-up, ask the server whether the refresh cookie still holds a session. The access token
 * was only in memory, so after a page reload this is how the user stays logged in.
 */
export function SessionBootstrap({ children }: { children: React.ReactNode }) {
  const dispatch = useAppDispatch();
  useEffect(() => {
    void refreshSession(dispatch);
  }, [dispatch]);
  return children;
}

export function App({
  store,
  realtime,
  calls,
  router,
}: {
  store: AppStore;
  realtime: Realtime;
  calls: CallManager;
  router?: ReturnType<typeof createBrowserRouter>;
}) {
  return (
    <Provider store={store}>
      <SessionBootstrap>
        <RealtimeProvider realtime={realtime}>
          <CallContext value={calls}>
            <RouterProvider router={router ?? createBrowserRouter(routes)} />
          </CallContext>
        </RealtimeProvider>
      </SessionBootstrap>
    </Provider>
  );
}
