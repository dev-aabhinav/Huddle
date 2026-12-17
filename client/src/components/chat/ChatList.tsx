import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { useAppSelector } from '../../app/hooks';
import { useGetChatsInfiniteQuery } from '../../api/chatsApi';
import { chatPeer, chatTitle } from '../../lib/chat';
import { timeAgo } from '../../lib/time';
import { unreadCount } from '../../realtime/cache';
import { useRealtime } from '../../realtime/context';
import { Avatar } from '../Avatar';
import { EmptyState, ErrorText, LoadMore, Spinner } from '../ui';
import { NewGroupForm } from './NewGroupForm';

/** Left column of the chat screen: every chat, newest activity first, with unread badges. */
export function ChatList() {
  const me = useAppSelector((s) => s.auth.user)!;
  const presence = useAppSelector((s) => s.chat.presence);
  const realtime = useRealtime();
  const [creating, setCreating] = useState(false);
  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useGetChatsInfiniteQuery();
  const chats = data?.pages.flatMap((p) => p.items) ?? [];

  // Show a green dot for direct-chat partners who are online.
  const peerIds = chats.flatMap((c) => chatPeer(c, me.id)?.id ?? []).join(',');
  useEffect(() => {
    if (peerIds) realtime.watchPresence(peerIds.split(','));
  }, [peerIds, realtime]);

  return (
    <section className="card flex h-full flex-col gap-2 overflow-hidden p-2" aria-label="Chats">
      <div className="flex items-center justify-between px-2 pt-1">
        <h1 className="text-lg font-semibold">Chats</h1>
        <Link to="/calls" className="btn-ghost ml-auto text-sm">
          Calls
        </Link>
        <button type="button" className="btn-ghost text-sm" onClick={() => setCreating(!creating)}>
          {creating ? 'Cancel' : '+ New group'}
        </button>
      </div>
      {creating && <NewGroupForm onDone={() => setCreating(false)} />}
      {isLoading && <Spinner label="Loading chats" />}
      <ErrorText error={error} />
      {!isLoading && chats.length === 0 && (
        <EmptyState>No chats yet. Open a friend’s profile and press Message.</EmptyState>
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {chats.map((chat) => {
          const peer = chatPeer(chat, me.id);
          const unread = unreadCount(chat, me.id);
          const last = chat.lastMessage;
          const preview = last
            ? `${last.senderId === me.id ? 'You: ' : ''}${last.text || (last.hasImage ? '📷 Photo' : '')}`
            : 'No messages yet';
          return (
            <li key={chat.id}>
              <NavLink
                to={`/chats/${chat.id}`}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 ${isActive ? 'bg-zinc-100 dark:bg-zinc-800' : ''}`
                }
              >
                <span className="relative">
                  <Avatar user={peer ?? { name: chatTitle(chat, me.id), avatar: null }} />
                  {peer && presence[peer.id]?.online && (
                    <span
                      className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-zinc-900"
                      aria-label="online"
                    />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`truncate ${unread > 0 ? 'font-semibold' : 'font-medium'}`}>
                      {chatTitle(chat, me.id)}
                    </span>
                    {last && (
                      <span className="muted shrink-0 text-xs">{timeAgo(last.createdAt)}</span>
                    )}
                  </span>
                  <span className="flex items-center justify-between gap-2">
                    <span className="muted truncate">{preview}</span>
                    {unread > 0 && (
                      <span
                        className="shrink-0 rounded-full bg-indigo-600 px-1.5 text-xs text-white"
                        aria-label={`${unread} unread`}
                      >
                        {unread}
                      </span>
                    )}
                  </span>
                </span>
              </NavLink>
            </li>
          );
        })}
      </ul>
      <LoadMore hasMore={hasNextPage} loading={isFetchingNextPage} onLoad={() => fetchNextPage()} />
    </section>
  );
}
