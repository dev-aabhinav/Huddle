import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { useAppSelector } from '../app/hooks';
import {
  useAddCommentMutation,
  useDeleteCommentMutation,
  useGetCommentsInfiniteQuery,
} from '../api/postsApi';
import type { Post } from '../api/types';
import { timeAgo } from '../lib/time';
import { Avatar } from './Avatar';
import { EmptyState, ErrorText, LoadMore, Spinner } from './ui';

export function Comments({ post }: { post: Post }) {
  const me = useAppSelector((s) => s.auth.user)!;
  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useGetCommentsInfiniteQuery(post.id);
  const [addComment, addState] = useAddCommentMutation();
  const [deleteComment] = useDeleteCommentMutation();
  const [text, setText] = useState('');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await addComment({ postId: post.id, text: text.trim() }).unwrap();
      setText('');
    } catch {
      // shown below
    }
  }

  const comments = data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section className="card space-y-3" aria-label="Comments">
      <h2 className="font-semibold">Comments</h2>
      {isLoading && <Spinner />}
      <ErrorText error={error} />
      {!isLoading && comments.length === 0 && <EmptyState>No comments yet.</EmptyState>}
      <ul className="space-y-3">
        {comments.map((c) => (
          <li key={c.id} className="flex gap-3">
            <Avatar user={c.author} size="sm" />
            <div className="min-w-0 flex-1 rounded-lg bg-zinc-100 px-3 py-2 dark:bg-zinc-800">
              <p className="text-sm">
                <Link to={`/u/${c.author.username}`} className="font-medium hover:underline">
                  {c.author.name}
                </Link>{' '}
                <span className="muted">· {timeAgo(c.createdAt)}</span>
              </p>
              <p className="whitespace-pre-wrap break-words text-sm">{c.text}</p>
            </div>
            {(c.author.id === me.id || post.author.id === me.id) && (
              <button
                type="button"
                className="btn-ghost self-start text-xs"
                onClick={() => deleteComment({ postId: post.id, commentId: c.id })}
                aria-label={`Delete comment by ${c.author.name}`}
              >
                ✕
              </button>
            )}
          </li>
        ))}
      </ul>
      <LoadMore hasMore={hasNextPage} loading={isFetchingNextPage} onLoad={() => fetchNextPage()} />
      <form onSubmit={onSubmit} className="flex gap-2">
        <label htmlFor="comment-text" className="sr-only">
          Write a comment
        </label>
        <input
          id="comment-text"
          className="input"
          placeholder="Write a comment…"
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={!text.trim() || addState.isLoading}>
          Send
        </button>
      </form>
      <ErrorText error={addState.error} />
    </section>
  );
}
