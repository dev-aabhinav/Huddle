import { configureStore, createListenerMiddleware } from '@reduxjs/toolkit';
import { api } from '../api/api';
import { authSlice } from '../features/auth/authSlice';
import { callSlice } from '../features/call/callSlice';
import { chatSlice } from '../features/chat/chatSlice';
import { applyTheme, themeSlice, themeToggled } from '../features/theme/themeSlice';

/**
 * Listener middleware: run side effects in response to actions, outside reducers (reducers must
 * stay pure). Here: when the theme changes, update the <html> class and localStorage.
 */
function createThemeListener() {
  const listener = createListenerMiddleware();
  listener.startListening({
    actionCreator: themeToggled,
    effect: (_action, { getState }) => applyTheme((getState() as RootState).theme.theme),
  });
  return listener;
}

/** A factory, so each test gets a fresh, independent store. */
export function makeStore() {
  const themeListener = createThemeListener();
  return configureStore({
    reducer: {
      auth: authSlice.reducer,
      theme: themeSlice.reducer,
      chat: chatSlice.reducer,
      call: callSlice.reducer,
      [api.reducerPath]: api.reducer,
    },
    // RTK Query's middleware handles caching, refetching and cache lifetimes.
    middleware: (getDefault) =>
      getDefault().prepend(themeListener.middleware).concat(api.middleware),
  });
}

export type AppStore = ReturnType<typeof makeStore>;
export type RootState = ReturnType<AppStore['getState']>;
export type AppDispatch = AppStore['dispatch'];
