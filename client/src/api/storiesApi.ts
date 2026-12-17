import { api } from './api';
import type { Story, StoryGroup, UserSummary } from './types';

export const storiesApi = api.injectEndpoints({
  endpoints: (build) => ({
    getStoryTray: build.query<{ items: StoryGroup[] }, void>({
      query: () => '/stories',
      providesTags: ['Stories'],
    }),
    createStory: build.mutation<{ story: Story }, { image: File; caption: string }>({
      query: ({ image, caption }) => {
        const body = new FormData();
        body.append('caption', caption);
        body.append('image', image);
        return { url: '/stories', method: 'POST', body };
      },
      invalidatesTags: ['Stories'],
    }),
    /** Mark seen. Patches the tray locally instead of refetching it, so the viewer doesn't jump. */
    markStorySeen: build.mutation<void, string>({
      query: (id) => ({ url: `/stories/${id}/view`, method: 'POST' }),
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        await queryFulfilled.catch(() => undefined);
        dispatch(
          storiesApi.util.updateQueryData('getStoryTray', undefined, (draft) => {
            for (const group of draft.items) {
              for (const story of group.stories) if (story.id === id) story.seen = true;
              group.allSeen = group.stories.every((s) => s.seen);
            }
          }),
        );
      },
    }),
    getStoryViewers: build.query<{ items: UserSummary[] }, string>({
      query: (id) => `/stories/${id}/viewers`,
    }),
    deleteStory: build.mutation<void, string>({
      query: (id) => ({ url: `/stories/${id}`, method: 'DELETE' }),
      invalidatesTags: ['Stories'],
    }),
  }),
});

export const {
  useGetStoryTrayQuery,
  useCreateStoryMutation,
  useMarkStorySeenMutation,
  useGetStoryViewersQuery,
  useDeleteStoryMutation,
} = storiesApi;
