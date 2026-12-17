import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useOpenDirectChatMutation } from '../api/chatsApi';
import {
  useGetProfileQuery,
  useGetUserFriendsInfiniteQuery,
  useGetUserPostsInfiniteQuery,
} from '../api/usersApi';
import { Avatar } from '../components/Avatar';
import { FriendButton } from '../components/FriendButton';
import { PostCard } from '../components/PostCard';
import { UserRow } from '../components/UserRow';
import { EmptyState, ErrorText, LoadMore, Spinner } from '../components/ui';
import { errorCode } from '../lib/errors';

export function ProfilePage() {
  const { username = '' } = useParams();
  const { data, isLoading, error } = useGetProfileQuery(username);
  const [tab, setTab] = useState<'posts' | 'friends'>('posts');

  if (isLoading) return <Spinner label="Loading profile" />;
  if (errorCode(error) === 'USER_NOT_FOUND')
    return <EmptyState>No user called @{username}.</EmptyState>;
  if (error || !data) return <ErrorText error={error} />;

  const { user, relationship } = data;
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <section className="card flex flex-col items-center gap-3 text-center sm:flex-row sm:items-start sm:text-left">
        <Avatar user={user} size="lg" />
        <div className="flex-1 space-y-2">
          <div>
            <h1 className="text-2xl font-bold">{user.name}</h1>
            <p className="muted">@{user.username}</p>
          </div>
          {user.detailsVisible ? (
            <>
              {user.bio && <p className="whitespace-pre-wrap">{user.bio}</p>}
              <p className="muted">
                {user.friendCount} {user.friendCount === 1 ? 'friend' : 'friends'} · joined{' '}
                {new Date(user.createdAt).toLocaleDateString(undefined, {
                  month: 'long',
                  year: 'numeric',
                })}
              </p>
            </>
          ) : (
            <p className="muted">🔒 This profile is visible to friends only.</p>
          )}
          {relationship === 'self' ? (
            <Link to="/settings" className="btn-secondary">
              Edit profile
            </Link>
          ) : (
            <div className="flex flex-wrap items-start gap-2">
              <FriendButton profile={data} />
              {relationship === 'friends' && <MessageButton username={user.username} />}
            </div>
          )}
        </div>
      </section>

      {user.detailsVisible && (
        <>
          <div role="tablist" className="flex gap-2">
            {(['posts', 'friends'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className={tab === t ? 'btn-primary' : 'btn-secondary'}
                onClick={() => setTab(t)}
              >
                {t === 'posts' ? 'Posts' : 'Friends'}
              </button>
            ))}
          </div>
          {tab === 'posts' ? (
            <UserPosts username={user.username} />
          ) : (
            <UserFriends username={user.username} />
          )}
        </>
      )}
    </div>
  );
}

/** Opens (or creates) the direct chat with a friend. */
function MessageButton({ username }: { username: string }) {
  const [openChat, { isLoading, error }] = useOpenDirectChatMutation();
  const navigate = useNavigate();
  return (
    <div>
      <button
        type="button"
        className="btn-primary"
        disabled={isLoading}
        onClick={async () => {
          const result = await openChat(username)
            .unwrap()
            .catch(() => null);
          if (result) navigate(`/chats/${result.chat.id}`);
        }}
      >
        💬 Message
      </button>
      <ErrorText error={error} />
    </div>
  );
}

function UserPosts({ username }: { username: string }) {
  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useGetUserPostsInfiniteQuery(username);
  const posts = data?.pages.flatMap((p) => p.items) ?? [];
  if (isLoading) return <Spinner />;
  return (
    <div className="space-y-4">
      <ErrorText error={error} />
      {posts.length === 0 && !error && <EmptyState>No posts yet.</EmptyState>}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} />
      ))}
      <LoadMore hasMore={hasNextPage} loading={isFetchingNextPage} onLoad={() => fetchNextPage()} />
    </div>
  );
}

function UserFriends({ username }: { username: string }) {
  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useGetUserFriendsInfiniteQuery(username);
  const friends = data?.pages.flatMap((p) => p.items) ?? [];
  if (isLoading) return <Spinner />;
  return (
    <section className="card">
      <ErrorText error={error} />
      {friends.length === 0 && !error && <EmptyState>No friends yet.</EmptyState>}
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {friends.map((f) => (
          <UserRow key={f.id} user={f} />
        ))}
      </ul>
      <LoadMore hasMore={hasNextPage} loading={isFetchingNextPage} onLoad={() => fetchNextPage()} />
    </section>
  );
}
