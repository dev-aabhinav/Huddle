import { describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { Chat, Message } from '../../api/types';
import { renderApp } from '../../test/render';
import { loggedIn, me, server } from '../../test/server';

const ravi = { id: 'u2', name: 'Ravi Kumar', username: 'ravi', avatar: null };

function message(seq: number, overrides: Partial<Message> = {}): Message {
  return {
    id: `m${seq}`,
    chatId: 'c1',
    seq,
    sender: ravi,
    clientMessageId: `00000000-0000-4000-8000-00000000000${seq}`,
    text: `hello ${seq}`,
    image: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

/** A direct chat between Asha (me) and Ravi with `history` stored on the "server". */
function setupChat(history: Message[], myLastRead = 0) {
  const stored = [...history];
  const chat = (): Chat => ({
    id: 'c1',
    type: 'direct',
    name: null,
    members: [
      {
        user: { id: me.id, name: me.name, username: me.username, avatar: null },
        lastDeliveredSeq: myLastRead,
        lastReadSeq: myLastRead,
      },
      { user: ravi, lastDeliveredSeq: 0, lastReadSeq: 0 },
    ],
    lastSeq: Math.max(0, ...stored.map((m) => m.seq)),
    lastMessage: null,
    lastMessageAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  });
  const afterRequests: number[] = [];
  server.use(
    http.get('*/api/chats', () => HttpResponse.json({ items: [chat()], nextCursor: null })),
    http.get('*/api/chats/c1', () => HttpResponse.json({ chat: chat() })),
    http.get('*/api/chats/c1/messages', ({ request }) => {
      const after = new URL(request.url).searchParams.get('after');
      if (after !== null) {
        afterRequests.push(Number(after));
        const items = stored.filter((m) => m.seq > Number(after)).sort((a, b) => a.seq - b.seq);
        return HttpResponse.json({ items, nextCursor: null });
      }
      const items = [...stored].sort((a, b) => b.seq - a.seq);
      return HttpResponse.json({ items, nextCursor: null });
    }),
  );
  return { stored, afterRequests };
}

/** Render logged in at /chats/c1 and wait for the socket to be connected. */
async function openChat() {
  loggedIn();
  const app = renderApp('/chats/c1');
  await waitFor(() => expect(app.store.getState().chat.connection).toBe('connected'));
  const log = await screen.findByRole('log', { name: 'Messages' });
  return { ...app, log };
}

describe('chat list', () => {
  it('shows each chat with its unread count', async () => {
    setupChat([message(1), message(2), message(3)], 1);
    loggedIn();
    renderApp('/chats');
    const list = await screen.findByRole('region', { name: 'Chats' });
    expect(await within(list).findByText('Ravi Kumar')).toBeInTheDocument();
    expect(within(list).getByLabelText('2 unread')).toHaveTextContent('2');
  });
});

describe('conversation', () => {
  it('shows history oldest first and marks it read over the socket', async () => {
    setupChat([message(1), message(2)]);
    const { log, socket } = await openChat();
    await within(log).findByText('hello 2');
    const texts = within(log)
      .getAllByText(/^hello \d$/)
      .map((el) => el.textContent);
    expect(texts).toEqual(['hello 1', 'hello 2']);
    await waitFor(() =>
      expect(socket.sent('message:read')).toContainEqual({ chatId: 'c1', seq: 2 }),
    );
  });

  it('a sent message shows as "Sending…" at once, then once (ack and broadcast are merged)', async () => {
    setupChat([]);
    const { log, socket } = await openChat();
    let release!: (value: unknown) => void;
    socket.respond = (event, data) => {
      if (event !== 'message:send') return { ok: true };
      const { clientMessageId, text } = data as { clientMessageId: string; text: string };
      return new Promise((resolve) => {
        release = () =>
          resolve({
            ok: true,
            message: message(1, {
              id: 'srv1',
              sender: { id: me.id, name: me.name, username: me.username, avatar: null },
              clientMessageId,
              text,
            }),
          });
      });
    };

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Message'), 'hi Ravi');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await within(log).findByText('Sending…')).toBeInTheDocument();
    expect(screen.getByLabelText('Message')).toHaveValue('');

    const sent = socket.sent('message:send')[0] as { clientMessageId: string; text: string };
    // The broadcast to my own room may arrive before the ack: same message, shown once.
    act(() =>
      socket.serverEmit(
        'message:new',
        message(1, {
          id: 'srv1',
          sender: { id: me.id, name: me.name, username: me.username, avatar: null },
          clientMessageId: sent.clientMessageId,
          text: 'hi Ravi',
        }),
      ),
    );
    await act(async () => release(undefined));
    await waitFor(() => expect(within(log).queryByText('Sending…')).not.toBeInTheDocument());
    expect(within(log).getAllByText('hi Ravi')).toHaveLength(1);
    expect(within(log).getByText(/Sent$/)).toBeInTheDocument();
  });

  it('retries with the SAME clientMessageId when no ack comes back', async () => {
    setupChat([]);
    const { log, socket } = await openChat();
    let attempts = 0;
    socket.respond = (event, data) => {
      if (event !== 'message:send') return { ok: true };
      attempts += 1;
      if (attempts < 3) throw new Error('operation has timed out');
      const { clientMessageId, text } = data as { clientMessageId: string; text: string };
      return {
        ok: true,
        message: message(1, {
          sender: { id: me.id, name: me.name, username: me.username, avatar: null },
          clientMessageId,
          text,
        }),
      };
    };
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Message'), 'third time lucky');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await within(log).findByText('third time lucky');
    await waitFor(() => expect(within(log).queryByText('Sending…')).not.toBeInTheDocument());
    const ids = socket
      .sent('message:send')
      .map((d) => (d as { clientMessageId: string }).clientMessageId);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
  });

  it('shows the server’s refusal with a Retry button', async () => {
    setupChat([]);
    const { log, socket } = await openChat();
    socket.respond = (event) =>
      event === 'message:send'
        ? {
            ok: false,
            error: { code: 'NOT_FRIENDS', message: 'You can only message your friends' },
          }
        : { ok: true };
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Message'), 'hello?');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await within(log).findByText(/You can only message your friends/)).toBeInTheDocument();
    expect(within(log).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('live messages appear, are acknowledged as delivered and read, and clear "typing…"', async () => {
    setupChat([message(1)]);
    const { log, socket } = await openChat();
    await within(log).findByText('hello 1');

    act(() => socket.serverEmit('typing', { chatId: 'c1', userId: ravi.id, typing: true }));
    expect(await screen.findByText('Ravi is typing…')).toBeInTheDocument();

    act(() => socket.serverEmit('message:new', message(2)));
    expect(await within(log).findByText('hello 2')).toBeInTheDocument();
    expect(screen.queryByText('Ravi is typing…')).not.toBeInTheDocument();
    expect(socket.sent('message:delivered')).toContainEqual({ chatId: 'c1', seq: 2 });
    await waitFor(() =>
      expect(socket.sent('message:read')).toContainEqual({ chatId: 'c1', seq: 2 }),
    );
  });

  it('receipts turn "Sent" into "Delivered" and then "Seen"', async () => {
    const mine = { id: me.id, name: me.name, username: me.username, avatar: null };
    setupChat([message(1, { sender: mine, text: 'did you get this?' })], 1);
    const { log, socket } = await openChat();
    expect(await within(log).findByText(/Sent$/)).toBeInTheDocument();
    act(() =>
      socket.serverEmit('receipt', {
        chatId: 'c1',
        userId: ravi.id,
        lastDeliveredSeq: 1,
        lastReadSeq: 0,
      }),
    );
    expect(await within(log).findByText(/Delivered$/)).toBeInTheDocument();
    act(() =>
      socket.serverEmit('receipt', {
        chatId: 'c1',
        userId: ravi.id,
        lastDeliveredSeq: 1,
        lastReadSeq: 1,
      }),
    );
    expect(await within(log).findByText(/Seen$/)).toBeInTheDocument();
  });

  it('after a reconnect, fetches what was missed (after=<last seq>) and shows it', async () => {
    const { stored, afterRequests } = setupChat([message(1), message(2)]);
    const { log, socket, store } = await openChat();
    await within(log).findByText('hello 2');

    act(() => socket.drop());
    expect(await screen.findByText(/Reconnecting/)).toBeInTheDocument();
    stored.push(message(3), message(4)); // sent while we were offline

    act(() => {
      socket.connect();
    });
    await waitFor(() => expect(store.getState().chat.connection).toBe('connected'));
    expect(await within(log).findByText('hello 4')).toBeInTheDocument();
    expect(within(log).getByText('hello 3')).toBeInTheDocument();
    expect(afterRequests).toContain(2);
  });

  it('starts the catch-up only when the server says the socket is in its rooms', async () => {
    const { stored, afterRequests } = setupChat([message(1)]);
    const { log, socket, store } = await openChat();
    await within(log).findByText('hello 1');
    act(() => socket.drop());
    stored.push(message(2));
    const before = afterRequests.length; // the first connection's catch-up

    act(() => {
      socket.connect({ ready: false });
    });
    await waitFor(() => expect(store.getState().chat.connection).toBe('connected'));
    // Connected, but the server hasn't confirmed the room joins yet: no catch-up so far.
    await new Promise((r) => setTimeout(r, 50));
    expect(afterRequests.slice(before)).toEqual([]);

    act(() => socket.serverEmit('session:ready'));
    expect(await within(log).findByText('hello 2')).toBeInTheDocument();
    expect(afterRequests.slice(before)).toEqual([1]);
  });
});

describe('notifications', () => {
  it('a pushed notification updates the bell badge', async () => {
    let count = 0;
    server.use(http.get('*/api/notifications/unread-count', () => HttpResponse.json({ count })));
    loggedIn();
    const { socket, store } = renderApp('/');
    await waitFor(() => expect(store.getState().chat.connection).toBe('connected'));
    await screen.findByRole('link', { name: 'Notifications' });

    count = 1;
    act(() =>
      socket.serverEmit('notification:new', {
        id: 'n1',
        type: 'post_liked',
        actor: ravi,
        postId: 'p1',
        read: false,
        createdAt: new Date().toISOString(),
      }),
    );
    expect(await screen.findByLabelText('1 unread notifications')).toBeInTheDocument();
  });
});
