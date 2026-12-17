import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { Account, Session } from '../../api/types';

/**
 * The login session. The access token lives ONLY here, in memory (ADR 0011): not in
 * localStorage, where any injected script could read it. A page reload loses it, and the app gets
 * a new one from the httpOnly refresh cookie (see api/baseQuery.ts → refreshSession).
 *
 * status:
 *   'checking'      app just started, asking the server whether the cookie is still valid
 *   'authenticated' we have an access token
 *   'anonymous'     no valid session
 */
export interface AuthState {
  status: 'checking' | 'authenticated' | 'anonymous';
  accessToken: string | null;
  user: Account | null;
}

const initialState: AuthState = { status: 'checking', accessToken: null, user: null };

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  // Reducers describe how state changes for each action. createSlice uses Immer, so "mutating"
  // the draft here actually produces a new immutable state object.
  reducers: {
    sessionStarted(state, action: PayloadAction<Session>) {
      state.status = 'authenticated';
      state.accessToken = action.payload.accessToken;
      state.user = action.payload.user;
    },
    tokenRefreshed(state, action: PayloadAction<Session>) {
      state.status = 'authenticated';
      state.accessToken = action.payload.accessToken;
      state.user = action.payload.user;
    },
    accountUpdated(state, action: PayloadAction<Account>) {
      state.user = action.payload;
    },
    loggedOut(state) {
      state.status = 'anonymous';
      state.accessToken = null;
      state.user = null;
    },
  },
});

export const { sessionStarted, tokenRefreshed, accountUpdated, loggedOut } = authSlice.actions;
