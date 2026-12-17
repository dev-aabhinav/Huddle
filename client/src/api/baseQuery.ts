import {
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import type { ThunkDispatch, UnknownAction } from '@reduxjs/toolkit';
import { loggedOut, tokenRefreshed, type AuthState } from '../features/auth/authSlice';
import type { Session } from './types';

/**
 * Absolute URL of the API. The API is always same-origin (Vite proxy in development, a Vercel
 * rewrite in production), so the refresh cookie is first-party (ADR 0011). Built from
 * location.origin because fetch in tests (Node) cannot resolve a bare relative "/api".
 */
export const API_BASE = `${window.location.origin}/api`;

const rawBaseQuery = fetchBaseQuery({
  baseUrl: API_BASE,
  // Send cookies with requests. Only /api/auth/* ever receives the refresh cookie (its Path).
  credentials: 'include',
  // Attach the in-memory access token to every request.
  prepareHeaders(headers, { getState }) {
    const token = (getState() as { auth: AuthState }).auth.accessToken;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  },
});

/**
 * Exchange the refresh cookie for a new access token.
 *
 * Only ONE refresh may run at a time. The server rotates the refresh token on every use
 * (ADR 0010): if three requests failed with 401 at once and each started its own refresh, the
 * 2nd and 3rd would present an already-used token. The server tolerates that for 10 seconds
 * (ADR 0023), but relying on the grace window is fragile. So the first caller starts the refresh
 * and everyone else awaits the same promise (a simple "mutex").
 */
let refreshInFlight: Promise<Session | null> | null = null;

export function refreshSession(dispatch: ThunkDispatch<unknown, unknown, UnknownAction>) {
  refreshInFlight ??= (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        dispatch(loggedOut());
        return null;
      }
      const session = (await res.json()) as Session;
      dispatch(tokenRefreshed(session));
      return session;
    } catch {
      // Network error: treat as logged out rather than leaving the app stuck "checking".
      dispatch(loggedOut());
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/** Endpoints where a 401 means "wrong credentials", not "token expired": never refresh for these. */
const NO_REFRESH =
  /^\/auth\/(login|signup|verify-email|resend-verification|forgot-password|reset-password|refresh|logout)$/;

function urlOf(args: string | FetchArgs): string {
  return typeof args === 'string' ? args : args.url;
}

/**
 * fetchBaseQuery + automatic re-authentication: when a request fails with 401, refresh the access
 * token once and retry the request once. If the refresh fails, the user is logged out.
 */
export const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  let result = await rawBaseQuery(args, api, extraOptions);
  if (result.error?.status === 401 && !NO_REFRESH.test(urlOf(args))) {
    const session = await refreshSession(api.dispatch);
    if (session) {
      result = await rawBaseQuery(args, api, extraOptions);
    }
  }
  return result;
};
