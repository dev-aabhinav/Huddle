import { api } from './api';
import type { CallRecord, IceServersResponse, Page } from './types';

export const callsApi = api.injectEndpoints({
  endpoints: (build) => ({
    /** Call history, newest first. Refetched when a call ends (the call manager invalidates 'Calls'). */
    getCalls: build.infiniteQuery<Page<CallRecord>, void, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ pageParam }) => ({ url: '/calls', params: pageParam ? { cursor: pageParam } : {} }),
      providesTags: ['Calls'],
    }),

    /**
     * STUN/TURN servers for one call. The TURN credentials in it expire, so it is fetched fresh
     * for every call and never kept (keepUnusedDataFor: 0).
     */
    getIceServers: build.query<IceServersResponse, void>({
      query: () => '/calls/ice-servers',
      keepUnusedDataFor: 0,
    }),
  }),
});

export const { useGetCallsInfiniteQuery } = callsApi;
