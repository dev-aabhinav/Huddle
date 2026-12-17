import { describe, expect, it } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import type { CallRecord, Chat } from '../../api/types';
import { renderApp } from '../../test/render';
import { loggedIn, me, server } from '../../test/server';

const ravi = { id: 'u2', name: 'Ravi Kumar', username: 'ravi', avatar: null };

const ringing: CallRecord = {
  id: 'call-1',
  kind: 'video',
  status: 'ringing',
  direction: 'incoming',
  peer: ravi,
  createdAt: new Date().toISOString(),
  answeredAt: null,
  endedAt: null,
};

async function renderLoggedIn(url: string) {
  loggedIn();
  const app = renderApp(url);
  await waitFor(() => expect(app.store.getState().chat.connection).toBe('connected'));
  return app;
}

describe('calls in the app', () => {
  it('an incoming call rings on any page; Accept opens the call screen, Hang up ends it', async () => {
    const user = userEvent.setup();
    const { socket, webrtc } = await renderLoggedIn('/');

    act(() => socket.serverEmit('call:incoming', ringing));
    const card = await screen.findByRole('alertdialog', { name: 'Incoming call from Ravi Kumar' });
    expect(card).toHaveTextContent('Incoming video call');
    expect(document.title).toContain('Ravi Kumar is calling');

    await user.click(screen.getByRole('button', { name: 'Accept' }));
    const screenDialog = await screen.findByRole('dialog', { name: 'Call with Ravi Kumar' });
    expect(screenDialog).toHaveTextContent('Connecting…');
    expect(socket.sent('call:accept')).toEqual([{ callId: 'call-1' }]);

    act(() => webrtc.peers[0]!.setConnectionState('connected'));
    expect(await screen.findByRole('status')).toHaveTextContent(/Connected · 0:0\d/);

    await user.click(screen.getByRole('button', { name: '🎙️ Mute' }));
    expect(screen.getByRole('button', { name: '🔇 Unmute' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.click(screen.getByRole('button', { name: 'Hang up' }));
    expect(socket.sent('call:hangup')).toEqual([{ callId: 'call-1' }]);
    expect(screen.getByRole('dialog')).toHaveTextContent('Call ended');
  });

  it('Decline stops the ringing', async () => {
    const user = userEvent.setup();
    const { socket } = await renderLoggedIn('/');
    act(() => socket.serverEmit('call:incoming', ringing));
    await user.click(await screen.findByRole('button', { name: 'Decline' }));
    expect(socket.sent('call:decline')).toEqual([{ callId: 'call-1' }]);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('the video call button in a chat calls that friend', async () => {
    const chat: Chat = {
      id: 'c1',
      type: 'direct',
      name: null,
      members: [
        {
          user: { id: me.id, name: me.name, username: me.username, avatar: null },
          lastDeliveredSeq: 0,
          lastReadSeq: 0,
        },
        { user: ravi, lastDeliveredSeq: 0, lastReadSeq: 0 },
      ],
      lastSeq: 0,
      lastMessage: null,
      lastMessageAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    server.use(
      http.get('*/api/chats/c1', () => HttpResponse.json({ chat })),
      http.get('*/api/chats/c1/messages', () => HttpResponse.json({ items: [], nextCursor: null })),
    );
    const user = userEvent.setup();
    const { socket } = await renderLoggedIn('/chats/c1');
    socket.respond = (event) =>
      event === 'call:invite'
        ? { ok: true, call: { ...ringing, direction: 'outgoing' } }
        : { ok: true, items: [] };

    await user.click(await screen.findByRole('button', { name: 'Video call Ravi Kumar' }));
    expect(socket.sent('call:invite')).toEqual([{ calleeId: 'u2', kind: 'video' }]);
    expect(await screen.findByRole('dialog', { name: 'Call with Ravi Kumar' })).toHaveTextContent(
      'Calling…',
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('the calls page lists history with missed calls highlighted', async () => {
    server.use(
      http.get('*/api/calls', () =>
        HttpResponse.json({
          items: [
            { ...ringing, id: 'k1', status: 'missed', endedAt: new Date().toISOString() },
            {
              ...ringing,
              id: 'k2',
              kind: 'audio',
              status: 'ended',
              direction: 'outgoing',
              answeredAt: '2026-12-17T10:00:00.000Z',
              endedAt: '2026-12-17T10:01:15.000Z',
            },
          ],
          nextCursor: null,
        }),
      ),
    );
    await renderLoggedIn('/calls');
    expect(await screen.findByText(/Missed video call/)).toHaveClass('text-red-600');
    expect(screen.getByText(/Voice call · 1:15/)).toBeInTheDocument();
  });
});
