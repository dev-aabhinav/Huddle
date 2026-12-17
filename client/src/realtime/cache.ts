import type { Chat, Message, Page } from '../api/types';

/**
 * Pure functions that merge live socket data into RTK Query's cached pages. Kept free of Redux so
 * they are easy to test (realtime/cache.test.ts). They MUTATE the draft they are given: they are
 * called inside updateQueryData, where Immer turns those mutations into a new immutable state.
 */

interface InfiniteData<T> {
  pages: Page<T>[];
  pageParams: string[];
}

/**
 * Put a message into a chat's cached history (pages are newest first). Returns false if it was
 * already there.
 *
 * Deduplicated by id AND clientMessageId: the sender gets the same message twice (the ack and
 * the broadcast to their own room), and a retried send can come back more than once. Kept in seq
 * order, because a catch-up fetch and a live event can arrive in either order.
 */
export function insertMessage(data: InfiniteData<Message>, message: Message): boolean {
  const all = data.pages.flatMap((p) => p.items);
  if (all.some((m) => m.id === message.id || m.clientMessageId === message.clientMessageId)) {
    return false;
  }
  const first = data.pages[0];
  if (!first) {
    data.pages.push({ items: [message], nextCursor: null });
    data.pageParams.push('');
    return true;
  }
  // Newest first: find the first item with a lower seq and insert before it. Messages newer
  // than everything loaded (the usual case) go to the very front.
  for (const page of data.pages) {
    const index = page.items.findIndex((m) => m.seq < message.seq);
    if (index !== -1) {
      page.items.splice(index, 0, message);
      return true;
    }
  }
  // Older than everything loaded: only append if no older page is still to be fetched,
  // otherwise that page will bring it.
  const last = data.pages.at(-1)!;
  if (last.nextCursor === null) last.items.push(message);
  return true;
}

/** Highest seq present in a cached history (0 if empty): the catch-up starting point. */
export function maxSeq(data: InfiniteData<Message> | undefined): number {
  return Math.max(0, ...(data?.pages.flatMap((p) => p.items.map((m) => m.seq)) ?? []));
}

/** Update a chat object for a new message: counter, preview, activity time. */
export function applyMessageToChat(chat: Chat, message: Message): void {
  if (message.seq > chat.lastSeq) chat.lastSeq = message.seq;
  if (!chat.lastMessage || message.seq >= chat.lastMessage.seq) {
    chat.lastMessage = {
      seq: message.seq,
      senderId: message.sender?.id ?? '',
      text: message.text,
      hasImage: message.image !== null,
      createdAt: message.createdAt,
    };
    chat.lastMessageAt = message.createdAt;
  }
  // The sender has read their own message.
  const sender = chat.members.find((m) => m.user.id === message.sender?.id);
  if (sender) {
    sender.lastReadSeq = Math.max(sender.lastReadSeq, message.seq);
    sender.lastDeliveredSeq = Math.max(sender.lastDeliveredSeq, message.seq);
  }
}

/**
 * Apply a new message to the cached chat list and move that chat to the top (most recent
 * activity first). Returns false if the chat is not in the cache (the caller refetches the list).
 */
export function applyMessageToChatList(data: InfiniteData<Chat>, message: Message): boolean {
  for (const page of data.pages) {
    const index = page.items.findIndex((c) => c.id === message.chatId);
    if (index === -1) continue;
    const [chat] = page.items.splice(index, 1);
    applyMessageToChat(chat!, message);
    data.pages[0]!.items.unshift(chat!);
    return true;
  }
  return false;
}

/** A member's receipt positions moved: update them, never backwards. */
export function applyReceipt(
  chat: Chat,
  receipt: { userId: string; lastDeliveredSeq: number; lastReadSeq: number },
): void {
  const member = chat.members.find((m) => m.user.id === receipt.userId);
  if (!member) return;
  member.lastDeliveredSeq = Math.max(member.lastDeliveredSeq, receipt.lastDeliveredSeq);
  member.lastReadSeq = Math.max(member.lastReadSeq, receipt.lastReadSeq);
}

export function unreadCount(chat: Chat, myId: string): number {
  const me = chat.members.find((m) => m.user.id === myId);
  return Math.max(0, chat.lastSeq - (me?.lastReadSeq ?? 0));
}
