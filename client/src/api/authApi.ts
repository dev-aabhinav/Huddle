import { api } from './api';
import { accountUpdated, loggedOut, sessionStarted } from '../features/auth/authSlice';
import type { Account, Session } from './types';

/**
 * When a mutation returns a session (login, verify-email, change-password), store it.
 * onQueryStarted runs when the request starts; awaiting queryFulfilled waits for success.
 */
async function storeSession(
  _arg: unknown,
  {
    dispatch,
    queryFulfilled,
  }: { dispatch: (a: unknown) => unknown; queryFulfilled: Promise<{ data: Session }> },
) {
  try {
    const { data } = await queryFulfilled;
    dispatch(sessionStarted(data));
  } catch {
    // The error is shown by the component that called the mutation.
  }
}

export const authApi = api.injectEndpoints({
  endpoints: (build) => ({
    signup: build.mutation<
      { message: string },
      { name: string; username: string; email: string; password: string }
    >({
      query: (body) => ({ url: '/auth/signup', method: 'POST', body }),
    }),
    verifyEmail: build.mutation<Session, { email: string; code: string }>({
      query: (body) => ({ url: '/auth/verify-email', method: 'POST', body }),
      onQueryStarted: storeSession,
    }),
    resendVerification: build.mutation<{ message: string }, { email: string }>({
      query: (body) => ({ url: '/auth/resend-verification', method: 'POST', body }),
    }),
    login: build.mutation<Session, { email: string; password: string }>({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      onQueryStarted: storeSession,
    }),
    forgotPassword: build.mutation<{ message: string }, { email: string }>({
      query: (body) => ({ url: '/auth/forgot-password', method: 'POST', body }),
    }),
    resetPassword: build.mutation<void, { email: string; code: string; newPassword: string }>({
      query: (body) => ({ url: '/auth/reset-password', method: 'POST', body }),
    }),
    changePassword: build.mutation<Session, { currentPassword: string; newPassword: string }>({
      query: (body) => ({ url: '/auth/change-password', method: 'POST', body }),
      // Changing the password ends every other session and returns a fresh one for this tab.
      onQueryStarted: storeSession,
    }),
    logout: build.mutation<void, void>({
      query: () => ({ url: '/auth/logout', method: 'POST' }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        // Log out locally even if the request fails (e.g. offline): the user asked to leave.
        await queryFulfilled.catch(() => undefined);
        dispatch(loggedOut());
        // Forget every cached response, so the next user on this browser sees none of it.
        dispatch(api.util.resetApiState());
      },
    }),
    logoutAll: build.mutation<void, void>({
      query: () => ({ url: '/auth/logout-all', method: 'POST' }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        await queryFulfilled;
        dispatch(loggedOut());
        dispatch(api.util.resetApiState());
      },
    }),
    deleteAccount: build.mutation<void, { password: string }>({
      query: (body) => ({ url: '/auth/account', method: 'DELETE', body }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        await queryFulfilled;
        dispatch(loggedOut());
        dispatch(api.util.resetApiState());
      },
    }),
    me: build.query<{ user: Account }, void>({
      query: () => '/auth/me',
      providesTags: ['Me'],
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled;
        dispatch(accountUpdated(data.user));
      },
    }),
  }),
});

export const {
  useSignupMutation,
  useVerifyEmailMutation,
  useResendVerificationMutation,
  useLoginMutation,
  useForgotPasswordMutation,
  useResetPasswordMutation,
  useChangePasswordMutation,
  useLogoutMutation,
  useLogoutAllMutation,
  useDeleteAccountMutation,
} = authApi;
