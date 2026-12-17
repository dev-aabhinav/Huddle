import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAppSelector } from '../../app/hooks';
import {
  useGetChatQuery,
  useGetMessagesInfiniteQuery,
  useLeaveChatMutation,
  useSendImageMessageMutation,
} from '../../api/chatsApi';
import type { Chat, Message } from '../../api/types';
import { chatPeer, chatTitle } from '../../lib/chat';
import { errorCode } from '../../lib/errors';
import { timeAgo } from '../../lib/time';
import { useRealtime } from '../../realtime/context';
import { Avatar } from '../Avatar';
import { CallButtons } from '../call/CallButtons';
import { EmptyState, ErrorText, LoadMore, Spinner } from '../ui';

/** Stop the "typing…" signal after this long without a keystroke. */
const TYPING_IDLE_MS = 3000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Receipt text under my newest message: Sent → Delivered → Seen (ADR 0021, high-water marks). */
function receiptLabel(chat: Chat, myId: string, seq: number): string {
  const others = chat.members.filter((m) => m.user.id !== myId);
  if (others.length === 0) return 'Sent';
  const seen = others.filter((m) => m.lastReadSeq >= seq).length;
  if (chat.type === 'direct') {
    if (seen > 0) return 'Seen';
    return others.some((m) => m.lastDeliveredSeq >= seq) ? 'Delivered' : 'Sent';
  }
  if (seen === others.length) return 'Seen by everyone';
  return seen > 0 ? `Seen by ${seen}` : 'Sent';
}

/** "online", "last seen 5 minutes ago", or nothing (not a friend, or never seen). */
function usePresenceLine(chat: Chat | undefined, myId: string): string {
  const realtime = useRealtime();
  const peer = chat ? chatPeer(chat, myId) : null;
  const info = useAppSelector((s) => (peer ? s.chat.presence[peer.id] : undefined));
  useEffect(() => {
    if (peer) realtime.watchPresence([peer.id]);
  }, [peer, realtime]);
  if (!info) return '';
  if (info.online) return 'online';
  return info.lastSeenAt ? `last seen ${timeAgo(info.lastSeenAt)}` : '';
}

export function Conversation({ chatId }: { chatId: string }) {
  const me = useAppSelector((s) => s.auth.user)!;
  const realtime = useRealtime();
  const navigate = useNavigate();
  const chatQuery = useGetChatQuery(chatId);
  const history = useGetMessagesInfiniteQuery(chatId);
  const outbox = useAppSelector((s) => s.chat.outbox);
  const typingIds = useAppSelector((s) => s.chat.typing[chatId]);
  const connection = useAppSelector((s) => s.chat.connection);
  const [leave] = useLeaveChatMutation();
  const chat = chatQuery.data?.chat;
  const presenceLine = usePresenceLine(chat, me.id);

  // Pages are newest first; the screen shows oldest at the top.
  const messages: Message[] = (history.data?.pages.flatMap((p) => p.items) ?? []).toReversed();
  const pending = Object.values(outbox).filter((o) => o.chatId === chatId);
  const myLastRead = chat?.members.find((m) => m.user.id === me.id)?.lastReadSeq ?? 0;
  const lastSeq = chat?.lastSeq ?? 0;

  // Read receipts: while this chat is on screen and the tab is visible, mark everything read.
  useEffect(() => {
    function markIfVisible() {
      if (lastSeq > myLastRead && document.visibilityState === 'visible') {
        realtime.markRead(chatId, lastSeq);
      }
    }
    markIfVisible();
    document.addEventListener('visibilitychange', markIfVisible);
    return () => document.removeEventListener('visibilitychange', markIfVisible);
  }, [chatId, lastSeq, myLastRead, realtime]);

  // Keep the newest message in view when one arrives (not when older pages load above).
  const bottomRef = useRef<HTMLDivElement>(null);
  const newestKey = `${messages.at(-1)?.id ?? ''}:${pending.length}`;
  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ block: 'end' });
  }, [newestKey]);

  if (chatQuery.isLoading) return <Spinner label="Loading chat" />;
  if (errorCode(chatQuery.error) === 'CHAT_NOT_FOUND') {
    return <EmptyState>This chat isn’t available.</EmptyState>;
  }
  if (!chat) return <ErrorText error={chatQuery.error} />;

  const title = chatTitle(chat, me.id);
  const peer = chatPeer(chat, me.id);
  const typingNames = (typingIds ?? [])
    .filter((id) => id !== me.id)
    .map((id) => chat.members.find((m) => m.user.id === id)?.user.name.split(' ')[0])
    .filter(Boolean);
  const myNewest = messages.findLast((m) => m.sender?.id === me.id);

  return (
    <section className="card flex h-full flex-col gap-2 p-0" aria-label={`Chat with ${title}`}>
      <header className="flex items-center gap-3 border-b border-zinc-100 p-3 dark:border-zinc-800">
        <Link to="/chats" className="btn-ghost px-2 md:hidden" aria-label="Back to chats">
          ←
        </Link>
        <Avatar user={peer ?? { name: title, avatar: null }} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">
            {peer ? (
              <Link to={`/u/${peer.username}`} className="hover:underline">
                {title}
              </Link>
            ) : (
              title
            )}
          </h2>
          <p className="muted truncate text-xs" aria-live="polite">
            {typingNames.length > 0
              ? `${typingNames.join(', ')} ${typingNames.length > 1 ? 'are' : 'is'} typing…`
              : chat.type === 'group'
                ? `${chat.members.length} members`
                : presenceLine}
          </p>
        </div>
        {peer && <CallButtons peer={peer} />}
        {chat.type === 'group' && (
          <button
            type="button"
            className="btn-ghost text-xs"
            onClick={async () => {
              if (!window.confirm(`Leave ${title}?`)) return;
              await leave(chatId)
                .unwrap()
                .catch(() => undefined);
              navigate('/chats');
            }}
          >
            Leave
          </button>
        )}
      </header>

      {connection !== 'connected' && (
        <p
          role="status"
          className="mx-3 rounded bg-amber-100 px-2 py-1 text-xs text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
        >
          Reconnecting… messages will send when you are back online.
        </p>
      )}

      <div
        className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3"
        role="log"
        aria-label="Messages"
      >
        <LoadMore
          hasMore={history.hasNextPage}
          loading={history.isFetchingNextPage}
          onLoad={() => history.fetchNextPage()}
        />
        {history.isLoading && <Spinner label="Loading messages" />}
        {!history.isLoading && messages.length === 0 && pending.length === 0 && (
          <EmptyState>Say hello 👋</EmptyState>
        )}
        {messages.map((m) => {
          const mine = m.sender?.id === me.id;
          return (
            <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
              {!mine && chat.type === 'group' && (
                <span className="muted px-1 text-xs">{m.sender?.name ?? 'Deleted user'}</span>
              )}
              <div
                className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${mine ? 'bg-indigo-600 text-white' : 'bg-zinc-100 dark:bg-zinc-800'}`}
              >
                {m.image && (
                  <a
                    href={m.image.full}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open photo full size"
                  >
                    <img src={m.image.feed} alt="" className="mb-1 max-h-64 rounded-lg" />
                  </a>
                )}
                {m.text && <p className="whitespace-pre-wrap break-words">{m.text}</p>}
              </div>
              <span className="muted px-1 text-[11px]">
                <time dateTime={m.createdAt}>{timeAgo(m.createdAt)}</time>
                {mine && m.id === myNewest?.id && ` · ${receiptLabel(chat, me.id, m.seq)}`}
              </span>
            </div>
          );
        })}
        {pending.map((p) => (
          <div key={p.clientMessageId} className="flex flex-col items-end">
            <div className="max-w-[80%] rounded-2xl bg-indigo-600/60 px-3 py-2 text-sm text-white">
              <p className="whitespace-pre-wrap break-words">{p.text}</p>
            </div>
            {p.status === 'sending' ? (
              <span className="muted px-1 text-[11px]">Sending…</span>
            ) : (
              <span className="px-1 text-[11px] text-red-600 dark:text-red-400">
                {p.error ?? 'Not delivered'} ·{' '}
                <button
                  type="button"
                  className="underline"
                  onClick={() => void realtime.retry(p.clientMessageId)}
                >
                  Retry
                </button>
              </span>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <MessageComposer chatId={chatId} />
    </section>
  );
}

function MessageComposer({ chatId }: { chatId: string }) {
  const realtime = useRealtime();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const typing = useRef<{ active: boolean; timer?: ReturnType<typeof setTimeout> }>({
    active: false,
  });
  const [sendImage, imageState] = useSendImageMessageMutation();

  function stopTyping() {
    clearTimeout(typing.current.timer);
    if (typing.current.active) realtime.setTyping(chatId, false);
    typing.current.active = false;
  }

  // Leaving the chat (or the page) while typing: tell the others we stopped.
  useEffect(() => stopTyping, [chatId]); // eslint-disable-line react-hooks/exhaustive-deps

  function onChange(value: string) {
    setText(value);
    // Send "typing" once when typing starts, not on every keystroke, and "stopped" after
    // a few idle seconds.
    if (!typing.current.active) {
      typing.current.active = true;
      realtime.setTyping(chatId, true);
    }
    clearTimeout(typing.current.timer);
    typing.current.timer = setTimeout(stopTyping, TYPING_IDLE_MS);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    stopTyping();
    realtime.sendText(chatId, trimmed);
    setText('');
  }

  async function onImage(file: File | undefined) {
    setError('');
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) return setError('Images must be 5 MB or smaller.');
    try {
      const { message } = await sendImage({
        chatId,
        clientMessageId: crypto.randomUUID(),
        image: file,
        text: '',
      }).unwrap();
      realtime.received(message);
    } catch {
      // shown below
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="space-y-1 border-t border-zinc-100 p-3 dark:border-zinc-800"
    >
      <div className="flex items-center gap-2">
        <label className="btn-ghost cursor-pointer px-2" title="Send a photo">
          <span aria-hidden="true">🖼️</span>
          <span className="sr-only">Send a photo</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="sr-only"
            disabled={imageState.isLoading}
            onChange={(e) => {
              void onImage(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        <label htmlFor="message-text" className="sr-only">
          Message
        </label>
        <input
          id="message-text"
          className="input"
          placeholder="Message"
          autoComplete="off"
          maxLength={2000}
          value={text}
          onChange={(e) => onChange(e.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={!text.trim()}>
          Send
        </button>
      </div>
      {imageState.isLoading && <p className="muted text-xs">Uploading photo…</p>}
      <ErrorText error={error || imageState.error} />
    </form>
  );
}
