import { api } from './api';
import type { AppNotification, Chat, Message, Page } from './types';

export const chatsApi = api.injectEndpoints({
  endpoints: (build) => ({
    /** My chats, most recently active first. Kept fresh by socket events (realtime/). */
    getChats: build.infiniteQuery<Page<Chat>, void, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ pageParam }) => ({ url: '/chats', params: pageParam ? { cursor: pageParam } : {} }),
      providesTags: ['Chats'],
    }),

    getChat: build.query<{ chat: Chat }, string>({
      query: (id) => `/chats/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Chat', id }],
    }),

    /**
     * History, newest first. Page params are seq numbers: the first page has none, then
     * "before=<lowest seq loaded>" (the server returns it as nextCursor).
     */
    getMessages: build.infiniteQuery<Page<Message>, string, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ queryArg, pageParam }) => ({
        url: `/chats/${queryArg}/messages`,
        params: pageParam ? { before: pageParam } : {},
      }),
      // Live messages are inserted into this cache by the socket handlers, so it is never
      // refetched just because something changed (it would throw away the scroll position).
      keepUnusedDataFor: 300,
    }),

    /** Catch-up after a reconnect: messages with seq > after, oldest first (ADR 0021). */
    getMessagesAfter: build.query<Page<Message>, { chatId: string; after: number }>({
      query: ({ chatId, after }) => ({
        url: `/chats/${chatId}/messages`,
        params: { after, limit: 100 },
      }),
      keepUnusedDataFor: 0,
    }),

    openDirectChat: build.mutation<{ chat: Chat }, string>({
      query: (username) => ({ url: '/chats/direct', method: 'POST', body: { username } }),
      invalidatesTags: ['Chats'],
    }),

    createGroup: build.mutation<{ chat: Chat }, { name: string; memberIds: string[] }>({
      query: (body) => ({ url: '/chats/group', method: 'POST', body }),
      invalidatesTags: ['Chats'],
    }),

    /** Image messages go over REST (multipart); the stored message also arrives by socket. */
    sendImageMessage: build.mutation<
      { message: Message },
      { chatId: string; clientMessageId: string; image: File; text: string }
    >({
      query: ({ chatId, clientMessageId, image, text }) => {
        const body = new FormData();
        body.append('clientMessageId', clientMessageId);
        body.append('text', text);
        body.append('image', image);
        return { url: `/chats/${chatId}/messages`, method: 'POST', body };
      },
    }),

    leaveChat: build.mutation<void, string>({
      query: (id) => ({ url: `/chats/${id}/leave`, method: 'POST' }),
      invalidatesTags: ['Chats'],
    }),

    getNotifications: build.infiniteQuery<Page<AppNotification>, void, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ pageParam }) => ({
        url: '/notifications',
        params: pageParam ? { cursor: pageParam } : {},
      }),
      providesTags: ['Notifications'],
    }),

    getUnreadNotificationCount: build.query<{ count: number }, void>({
      query: () => '/notifications/unread-count',
      providesTags: ['Notifications'],
    }),

    markNotificationsRead: build.mutation<void, void>({
      query: () => ({ url: '/notifications/read', method: 'POST' }),
      // Set the badge to 0 directly instead of invalidating: refetching the list now would
      // remove the "new" highlight while the user is looking at it.
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        await queryFulfilled;
        dispatch(
          chatsApi.util.updateQueryData('getUnreadNotificationCount', undefined, (draft) => {
            draft.count = 0;
          }),
        );
      },
    }),
  }),
});

export const {
  useGetChatsInfiniteQuery,
  useGetChatQuery,
  useGetMessagesInfiniteQuery,
  useOpenDirectChatMutation,
  useCreateGroupMutation,
  useSendImageMessageMutation,
  useLeaveChatMutation,
  useGetNotificationsInfiniteQuery,
  useGetUnreadNotificationCountQuery,
  useMarkNotificationsReadMutation,
} = chatsApi;
