import { useEffect } from 'react';
import { Link } from 'react-router';
import {
  useGetNotificationsInfiniteQuery,
  useMarkNotificationsReadMutation,
} from '../api/chatsApi';
import type { AppNotification } from '../api/types';
import { Avatar } from '../components/Avatar';
import { EmptyState, ErrorText, LoadMore, Spinner } from '../components/ui';
import { timeAgo } from '../lib/time';

function describe(n: AppNotification): { text: string; to: string } {
  const who = n.actor?.name ?? 'Someone';
  switch (n.type) {
    case 'friend_request':
      return { text: `${who} sent you a friend request`, to: '/friends' };
    case 'friend_accepted':
      return {
        text: `${who} accepted your friend request`,
        to: n.actor ? `/u/${n.actor.username}` : '/friends',
      };
    case 'post_liked':
      return { text: `${who} liked your post`, to: `/posts/${n.postId}` };
    case 'post_commented':
      return { text: `${who} commented on your post`, to: `/posts/${n.postId}` };
    case 'call_missed':
      return { text: `You missed a call from ${who}`, to: '/calls' };
  }
}

export function NotificationsPage() {
  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useGetNotificationsInfiniteQuery();
  const [markRead] = useMarkNotificationsReadMutation();
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const hasUnread = items.some((n) => !n.read);

  // Opening the page counts as reading them. The list keeps its highlight until it is next
  // loaded, so you can still see which ones were new.
  useEffect(() => {
    if (hasUnread) void markRead();
  }, [hasUnread, markRead]);

  return (
    <section className="card mx-auto max-w-xl" aria-label="Notifications">
      <h1 className="mb-2 text-lg font-semibold">Notifications</h1>
      {isLoading && <Spinner />}
      <ErrorText error={error} />
      {!isLoading && items.length === 0 && <EmptyState>Nothing yet.</EmptyState>}
      <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
        {items.map((n) => {
          const { text, to } = describe(n);
          return (
            <li key={n.id}>
              <Link
                to={to}
                className={`flex items-center gap-3 rounded-lg p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 ${n.read ? '' : 'bg-indigo-50 dark:bg-indigo-950/40'}`}
              >
                <Avatar user={n.actor ?? { name: '?', avatar: null }} size="sm" />
                <span className="flex-1 text-sm">{text}</span>
                <time className="muted text-xs" dateTime={n.createdAt}>
                  {timeAgo(n.createdAt)}
                </time>
              </Link>
            </li>
          );
        })}
      </ul>
      <LoadMore hasMore={hasNextPage} loading={isFetchingNextPage} onLoad={() => fetchNextPage()} />
    </section>
  );
}
