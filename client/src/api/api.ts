import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from './baseQuery';

/**
 * The one RTK Query API object. Each feature adds its endpoints with api.injectEndpoints (see
 * the other files in this folder), so this file stays small.
 *
 * Tags power cache invalidation: a query "provides" tags, a mutation "invalidates" tags, and
 * every cached query holding an invalidated tag is refetched automatically. Example: accepting a
 * friend request invalidates 'Friends', so the friend list on screen reloads by itself.
 */
export const api = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  tagTypes: [
    'Me',
    'Profile',
    'Friends',
    'Requests',
    'Suggestions',
    'Feed',
    'Post',
    'Comments',
    'Stories',
    'Chats',
    'Chat',
    'Messages',
    'Calls',
    'Notifications',
  ],
  endpoints: () => ({}),
});
