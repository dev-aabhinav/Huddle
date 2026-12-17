import { api } from './api';
import { accountUpdated } from '../features/auth/authSlice';
import type { Account, Page, Post, ProfileResponse, UserSummary } from './types';

/** Store the updated account in the auth slice too, so the navbar avatar/name update at once. */
async function syncAccount(
  _arg: unknown,
  {
    dispatch,
    queryFulfilled,
  }: { dispatch: (a: unknown) => unknown; queryFulfilled: Promise<{ data: { user: Account } }> },
) {
  try {
    const { data } = await queryFulfilled;
    dispatch(accountUpdated(data.user));
  } catch {
    // shown by the caller
  }
}

export const usersApi = api.injectEndpoints({
  endpoints: (build) => ({
    getProfile: build.query<ProfileResponse, string>({
      query: (username) => `/users/${encodeURIComponent(username)}`,
      providesTags: (_r, _e, username) => [{ type: 'Profile', id: username }],
    }),

    // Infinite queries (RTK Query 2.6+): RTK keeps every loaded page in data.pages and knows how
    // to ask for the next one from getNextPageParam. Used for every cursor-paginated list.
    searchUsers: build.infiniteQuery<Page<UserSummary>, string, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ queryArg, pageParam }) => ({
        url: '/users/search',
        params: { q: queryArg, limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
      }),
    }),

    getUserFriends: build.infiniteQuery<Page<UserSummary>, string, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ queryArg, pageParam }) => ({
        url: `/users/${encodeURIComponent(queryArg)}/friends`,
        params: pageParam ? { cursor: pageParam } : {},
      }),
      providesTags: ['Friends'],
    }),

    getUserPosts: build.infiniteQuery<Page<Post>, string, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ queryArg, pageParam }) => ({
        url: `/users/${encodeURIComponent(queryArg)}/posts`,
        params: pageParam ? { cursor: pageParam } : {},
      }),
      providesTags: (_r, _e, username) => [{ type: 'Feed', id: `user:${username}` }],
    }),

    updateMe: build.mutation<
      { user: Account },
      Partial<Pick<Account, 'name' | 'username' | 'bio' | 'privacy'>>
    >({
      query: (body) => ({ url: '/users/me', method: 'PATCH', body }),
      onQueryStarted: syncAccount,
      invalidatesTags: ['Profile', 'Me'],
    }),

    setAvatar: build.mutation<{ user: Account }, File>({
      query: (file) => {
        // FormData = a multipart/form-data body. The browser sets the Content-Type header with
        // the boundary itself, so we must NOT set it by hand.
        const body = new FormData();
        body.append('avatar', file);
        return { url: '/users/me/avatar', method: 'PUT', body };
      },
      onQueryStarted: syncAccount,
      invalidatesTags: ['Profile', 'Feed', 'Friends', 'Stories'],
    }),

    removeAvatar: build.mutation<{ user: Account }, void>({
      query: () => ({ url: '/users/me/avatar', method: 'DELETE' }),
      onQueryStarted: syncAccount,
      invalidatesTags: ['Profile', 'Feed', 'Friends', 'Stories'],
    }),
  }),
});

export const {
  useGetProfileQuery,
  useSearchUsersInfiniteQuery,
  useGetUserFriendsInfiniteQuery,
  useGetUserPostsInfiniteQuery,
  useUpdateMeMutation,
  useSetAvatarMutation,
  useRemoveAvatarMutation,
} = usersApi;
