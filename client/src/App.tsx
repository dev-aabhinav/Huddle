import { useEffect } from 'react';
import { Provider } from 'react-redux';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { useAppDispatch } from './app/hooks';
import type { AppStore } from './app/store';
import { refreshSession } from './api/baseQuery';
import { routes } from './routes';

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
  router,
}: {
  store: AppStore;
  router?: ReturnType<typeof createBrowserRouter>;
}) {
  return (
    <Provider store={store}>
      <SessionBootstrap>
        <RouterProvider router={router ?? createBrowserRouter(routes)} />
      </SessionBootstrap>
    </Provider>
  );
}
