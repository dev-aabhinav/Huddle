import type { Patch } from 'immer';
import { api } from './api';
import type { Comment, Page, Post } from './types';
import { usersApi } from './usersApi';

type LikeState = { likeCount: number; likedByMe: boolean };

export const postsApi = api.injectEndpoints({
  endpoints: (build) => ({
    getFeed: build.infiniteQuery<Page<Post>, void, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ pageParam }) => ({
        url: '/posts/feed',
        params: pageParam ? { cursor: pageParam } : {},
      }),
      providesTags: [{ type: 'Feed', id: 'mine' }],
    }),

    getPost: build.query<{ post: Post }, string>({
      query: (id) => `/posts/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Post', id }],
    }),

    createPost: build.mutation<{ post: Post }, { text: string; images: File[] }>({
      query: ({ text, images }) => {
        if (images.length === 0) return { url: '/posts', method: 'POST', body: { text } };
        const body = new FormData();
        body.append('text', text);
        for (const file of images) body.append('images', file);
        return { url: '/posts', method: 'POST', body };
      },
      // Refetch feeds (mine and any profile feed): the new post must appear at the top.
      invalidatesTags: ['Feed'],
    }),

    deletePost: build.mutation<void, string>({
      query: (id) => ({ url: `/posts/${id}`, method: 'DELETE' }),
      invalidatesTags: (_r, _e, id) => ['Feed', { type: 'Post', id }],
    }),

    /**
     * Like / unlike with an OPTIMISTIC update: the heart and the count change instantly, before
     * the server answers. The same post can be cached in several places (my feed, a profile's
     * posts, the post page), so every copy is patched. If the request fails, every patch is
     * undone; when it succeeds, the server's exact numbers are written in.
     */
    setLike: build.mutation<LikeState, { postId: string; liked: boolean }>({
      query: ({ postId, liked }) => ({
        url: `/posts/${postId}/like`,
        method: liked ? 'PUT' : 'DELETE',
      }),
      async onQueryStarted({ postId, liked }, { dispatch, getState, queryFulfilled }) {
        const apply = (post: Post, next?: LikeState) => {
          if (post.id !== postId) return;
          if (next) {
            post.likeCount = next.likeCount;
            post.likedByMe = next.likedByMe;
          } else if (post.likedByMe !== liked) {
            post.likedByMe = liked;
            post.likeCount += liked ? 1 : -1;
          }
        };
        const patchEverywhere = (next?: LikeState) => {
          const undo: (() => void)[] = [];
          const state = getState() as Parameters<typeof usersApi.util.selectCachedArgsForQuery>[0];
          const remember = (result: { undo: () => void; patches: Patch[] }) => {
            if (result.patches.length > 0) undo.push(result.undo);
          };
          remember(
            dispatch(
              postsApi.util.updateQueryData('getFeed', undefined, (d) =>
                d.pages.forEach((p) => p.items.forEach((post) => apply(post, next))),
              ),
            ),
          );
          for (const username of usersApi.util.selectCachedArgsForQuery(state, 'getUserPosts')) {
            remember(
              dispatch(
                usersApi.util.updateQueryData('getUserPosts', username, (d) =>
                  d.pages.forEach((p) => p.items.forEach((post) => apply(post, next))),
                ),
              ),
            );
          }
          remember(
            dispatch(postsApi.util.updateQueryData('getPost', postId, (d) => apply(d.post, next))),
          );
          return () => undo.forEach((fn) => fn());
        };

        const rollback = patchEverywhere();
        try {
          const { data } = await queryFulfilled;
          patchEverywhere(data);
        } catch {
          rollback();
        }
      },
    }),

    getComments: build.infiniteQuery<Page<Comment>, string, string>({
      infiniteQueryOptions: {
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined,
      },
      query: ({ queryArg, pageParam }) => ({
        url: `/posts/${queryArg}/comments`,
        params: pageParam ? { cursor: pageParam } : {},
      }),
      providesTags: (_r, _e, postId) => [{ type: 'Comments', id: postId }],
    }),

    addComment: build.mutation<{ comment: Comment }, { postId: string; text: string }>({
      query: ({ postId, text }) => ({
        url: `/posts/${postId}/comments`,
        method: 'POST',
        body: { text },
      }),
      invalidatesTags: (_r, _e, { postId }) => [
        { type: 'Comments', id: postId },
        { type: 'Post', id: postId },
        'Feed',
      ],
    }),

    deleteComment: build.mutation<void, { postId: string; commentId: string }>({
      query: ({ postId, commentId }) => ({
        url: `/posts/${postId}/comments/${commentId}`,
        method: 'DELETE',
      }),
      invalidatesTags: (_r, _e, { postId }) => [
        { type: 'Comments', id: postId },
        { type: 'Post', id: postId },
        'Feed',
      ],
    }),
  }),
});

export const {
  useGetFeedInfiniteQuery,
  useGetPostQuery,
  useCreatePostMutation,
  useDeletePostMutation,
  useSetLikeMutation,
  useGetCommentsInfiniteQuery,
  useAddCommentMutation,
  useDeleteCommentMutation,
} = postsApi;
