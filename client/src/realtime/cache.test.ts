import { describe, expect, it } from 'vitest';
import type { Chat, Message, Page } from '../api/types';
import { applyMessageToChatList, applyReceipt, insertMessage, maxSeq, unreadCount } from './cache';

const user = (id: string) => ({ id, name: id, username: id, avatar: null });

function msg(seq: number, overrides: Partial<Message> = {}): Message {
  return {
    id: `m${seq}`,
    chatId: 'c1',
    seq,
    sender: user('u2'),
    clientMessageId: `client-${seq}`,
    text: `message ${seq}`,
    image: null,
    createdAt: new Date(2026, 11, 17, 10, seq).toISOString(),
    ...overrides,
  };
}

function history(...pages: { seqs: number[]; next: string | null }[]) {
  return {
    pages: pages.map(({ seqs, next }) => ({ items: seqs.map((s) => msg(s)), nextCursor: next })),
    pageParams: pages.map(() => ''),
  };
}

const seqs = (d: { pages: Page<Message>[] }) => d.pages.flatMap((p) => p.items.map((m) => m.seq));

function chat(id: string, lastSeq: number, reads: Record<string, number> = {}): Chat {
  return {
    id,
    type: 'direct',
    name: null,
    members: ['u1', 'u2'].map((u) => ({
      user: user(u),
      lastDeliveredSeq: reads[u] ?? 0,
      lastReadSeq: reads[u] ?? 0,
    })),
    lastSeq,
    lastMessage: null,
    lastMessageAt: new Date(2026, 11, 1).toISOString(),
    createdAt: new Date(2026, 11, 1).toISOString(),
  };
}

describe('insertMessage', () => {
  it('puts a new message at the front (pages are newest first)', () => {
    const d = history({ seqs: [3, 2, 1], next: null });
    expect(insertMessage(d, msg(4))).toBe(true);
    expect(seqs(d)).toEqual([4, 3, 2, 1]);
  });

  it('ignores the same message twice, by id or by clientMessageId (ack + broadcast)', () => {
    const d = history({ seqs: [2, 1], next: null });
    expect(insertMessage(d, msg(2))).toBe(false);
    expect(insertMessage(d, msg(9, { id: 'other', clientMessageId: 'client-1' }))).toBe(false);
    expect(seqs(d)).toEqual([2, 1]);
  });

  it('keeps seq order when messages arrive out of order (catch-up vs live)', () => {
    const d = history({ seqs: [5, 3], next: null });
    insertMessage(d, msg(4));
    insertMessage(d, msg(6));
    expect(seqs(d)).toEqual([6, 5, 4, 3]);
  });

  it('does not append an old message while older pages are still unloaded', () => {
    const unloaded = history({ seqs: [9, 8], next: '8' });
    insertMessage(unloaded, msg(2));
    expect(seqs(unloaded)).toEqual([9, 8]); // the page for seq 2 will bring it
    const complete = history({ seqs: [9, 8], next: null });
    insertMessage(complete, msg(2));
    expect(seqs(complete)).toEqual([9, 8, 2]);
  });

  it('maxSeq gives the catch-up starting point', () => {
    expect(maxSeq(history({ seqs: [7, 6], next: '6' }, { seqs: [5], next: null }))).toBe(7);
    expect(maxSeq(undefined)).toBe(0);
  });
});

describe('chat list and receipts', () => {
  it('a new message moves its chat to the top and updates counter and preview', () => {
    const d = {
      pages: [{ items: [chat('a', 1), chat('c1', 3)], nextCursor: null }],
      pageParams: [''],
    };
    expect(applyMessageToChatList(d, msg(4))).toBe(true);
    const top = d.pages[0]!.items[0]!;
    expect(top.id).toBe('c1');
    expect(top.lastSeq).toBe(4);
    expect(top.lastMessage).toMatchObject({ seq: 4, senderId: 'u2', text: 'message 4' });
    // The sender has read their own message.
    expect(top.members.find((m) => m.user.id === 'u2')?.lastReadSeq).toBe(4);
    expect(applyMessageToChatList(d, msg(5, { chatId: 'unknown' }))).toBe(false);
  });

  it('receipts only move forward; unread = lastSeq - my lastReadSeq', () => {
    const c = chat('c1', 10, { u1: 4 });
    expect(unreadCount(c, 'u1')).toBe(6);
    applyReceipt(c, { userId: 'u1', lastDeliveredSeq: 8, lastReadSeq: 8 });
    applyReceipt(c, { userId: 'u1', lastDeliveredSeq: 5, lastReadSeq: 5 }); // late, older event
    expect(unreadCount(c, 'u1')).toBe(2);
  });
});
