import { api } from './api';
import type { FriendRequest, Page, Suggestion, UserSummary } from './types';

/** Any change to friendships can change all of these views. */
export const FRIENDSHIP_TAGS = [
  'Friends',
  'Requests',
  'Suggestions',
  'Profile',
  'Feed',
  'Stories',
] as const;

export const friendsApi = api.injectEndpoints({
  endpoints: (build) => ({
    getMyFriends: build.infiniteQuery<Page<UserSummary>, void, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ pageParam }) => ({
        url: '/friends',
        params: pageParam ? { cursor: pageParam } : {},
      }),
      providesTags: ['Friends'],
    }),
    getSuggestions: build.query<{ items: Suggestion[] }, void>({
      query: () => '/friends/suggestions',
      providesTags: ['Suggestions'],
    }),
    getIncomingRequests: build.query<{ items: FriendRequest[] }, void>({
      query: () => '/friends/requests/incoming',
      providesTags: ['Requests'],
    }),
    getOutgoingRequests: build.query<{ items: FriendRequest[] }, void>({
      query: () => '/friends/requests/outgoing',
      providesTags: ['Requests'],
    }),
    sendFriendRequest: build.mutation<{ status: 'pending' | 'friends' }, string>({
      query: (username) => ({ url: '/friends/requests', method: 'POST', body: { username } }),
      invalidatesTags: [...FRIENDSHIP_TAGS],
    }),
    acceptFriendRequest: build.mutation<{ user: UserSummary }, string>({
      query: (id) => ({ url: `/friends/requests/${id}/accept`, method: 'POST' }),
      invalidatesTags: [...FRIENDSHIP_TAGS],
    }),
    rejectFriendRequest: build.mutation<void, string>({
      query: (id) => ({ url: `/friends/requests/${id}/reject`, method: 'POST' }),
      invalidatesTags: [...FRIENDSHIP_TAGS],
    }),
    cancelFriendRequest: build.mutation<void, string>({
      query: (id) => ({ url: `/friends/requests/${id}`, method: 'DELETE' }),
      invalidatesTags: [...FRIENDSHIP_TAGS],
    }),
    unfriend: build.mutation<void, string>({
      query: (userId) => ({ url: `/friends/${userId}`, method: 'DELETE' }),
      invalidatesTags: [...FRIENDSHIP_TAGS],
    }),
  }),
});

export const {
  useGetMyFriendsInfiniteQuery,
  useGetSuggestionsQuery,
  useGetIncomingRequestsQuery,
  useGetOutgoingRequestsQuery,
  useSendFriendRequestMutation,
  useAcceptFriendRequestMutation,
  useRejectFriendRequestMutation,
  useCancelFriendRequestMutation,
  useUnfriendMutation,
} = friendsApi;
