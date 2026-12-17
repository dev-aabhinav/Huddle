import { Link } from 'react-router';
import { useAppSelector } from '../app/hooks';
import type { Post } from '../api/types';
import { useDeletePostMutation, useSetLikeMutation } from '../api/postsApi';
import { timeAgo } from '../lib/time';
import { Avatar } from './Avatar';

export function PostCard({
  post,
  showCommentLink = true,
}: {
  post: Post;
  showCommentLink?: boolean;
}) {
  const me = useAppSelector((s) => s.auth.user);
  const [setLike, { isLoading: liking }] = useSetLikeMutation();
  const [deletePost, { isLoading: deleting }] = useDeletePostMutation();
  const mine = me?.id === post.author.id;

  return (
    <article className="card space-y-3" aria-label={`Post by ${post.author.name}`}>
      <header className="flex items-center gap-3">
        <Link to={`/u/${post.author.username}`}>
          <Avatar user={post.author} />
        </Link>
        <div className="min-w-0 flex-1">
          <Link to={`/u/${post.author.username}`} className="font-medium hover:underline">
            {post.author.name}
          </Link>
          <p className="muted">
            <Link to={`/posts/${post.id}`} className="hover:underline">
              <time dateTime={post.createdAt}>{timeAgo(post.createdAt)}</time>
            </Link>
          </p>
        </div>
        {mine && (
          <button
            type="button"
            className="btn-ghost text-xs"
            disabled={deleting}
            onClick={() => {
              if (window.confirm('Delete this post?')) deletePost(post.id);
            }}
          >
            Delete
          </button>
        )}
      </header>

      {/* whitespace-pre-wrap keeps the line breaks the author typed. React escapes the text,
          so a post containing <script> is shown as text, never run. */}
      {post.text && <p className="whitespace-pre-wrap break-words">{post.text}</p>}

      {post.images.length > 0 && (
        <div className={`grid gap-2 ${post.images.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {post.images.map((img, i) => (
            // The image itself has no description (posts don't collect alt text yet), so the
            // link carries a name; without one a screen reader would announce an empty link.
            <a
              key={img.full}
              href={img.full}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open image ${i + 1} of ${post.images.length} full size`}
            >
              <img
                src={post.images.length > 1 ? img.thumb : img.feed}
                alt=""
                loading="lazy"
                className="w-full rounded-lg object-cover"
              />
            </a>
          ))}
        </div>
      )}

      <footer className="flex items-center gap-2 border-t border-zinc-100 pt-2 dark:border-zinc-800">
        <button
          type="button"
          className="btn-ghost"
          aria-pressed={post.likedByMe}
          disabled={liking}
          onClick={() => setLike({ postId: post.id, liked: !post.likedByMe })}
        >
          <span aria-hidden="true">{post.likedByMe ? '❤️' : '🤍'}</span>
          {post.likedByMe ? 'Liked' : 'Like'}
          <span className="muted">{post.likeCount}</span>
        </button>
        {showCommentLink && (
          <Link to={`/posts/${post.id}`} className="btn-ghost">
            💬 Comments <span className="muted">{post.commentCount}</span>
          </Link>
        )}
      </footer>
    </article>
  );
}
