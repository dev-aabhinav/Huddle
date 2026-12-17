import { io, type Socket } from 'socket.io-client';
import { api } from '../api/api';
import { refreshSession } from '../api/baseQuery';
import { chatsApi } from '../api/chatsApi';
import { FRIENDSHIP_TAGS } from '../api/friendsApi';
import type { Message } from '../api/types';
import type { AppStore } from '../app/store';
import {
  connectionChanged,
  outboxAdded,
  outboxConfirmed,
  outboxStatus,
  presenceReceived,
  typingChanged,
} from '../features/chat/chatSlice';
import {
  applyMessageToChat,
  applyMessageToChatList,
  applyReceipt,
  insertMessage,
  maxSeq,
} from './cache';
import type { ClientToServerEvents, ServerToClientEvents } from './events';

export type HuddleSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** How long to wait for the server's ack before sending again (same clientMessageId). */
export const SEND_TIMEOUT_MS = 5000;
export const MAX_SEND_ATTEMPTS = 3;
/** Clear a "typing…" indicator if no "stopped" event arrives (lost event, closed tab). */
const TYPING_EXPIRY_MS = 6000;
/** Give up re-authenticating after this many refused connections in a row. */
const MAX_AUTH_RETRIES = 3;
/** Refresh the access token this long before it expires, so the socket is never closed for it. */
const REFRESH_BEFORE_EXPIRY_MS = 60_000;

/**
 * When a JWT expires, read from its payload (ms since 1970). Only READ: the browser can't and
 * needn't verify the signature; the server does that when the token is used.
 */
export function tokenExpiry(token: string): number | null {
  try {
    const payload = token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(payload)) as { exp?: number };
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * The real socket. `auth` is a function, so every (re)connection sends the CURRENT access token
 * from the store, not the one we had when the page loaded.
 *
 * URL: empty → this page's own origin (Vite proxies /socket.io in development). In production
 * VITE_SOCKET_URL points straight at the API, because Vercel rewrites can't carry WebSockets.
 */
export function createBrowserSocket(getToken: () => string | null): HuddleSocket {
  const url = import.meta.env.VITE_SOCKET_URL || undefined;
  const options = {
    autoConnect: false,
    auth: (cb: (data: object) => void) => cb({ token: getToken() }),
  };
  return url ? io(url, options) : io(options);
}

/**
 * Connects the Redux store to Socket.IO:
 * - incoming events patch the RTK Query cache (messages, chat list, receipts) or the chat slice
 *   (presence, typing);
 * - outgoing messages go through an outbox with retries (ADR 0021);
 * - after every (re)connect it catches up on missed messages and refetches what may be stale.
 *
 * Hostel analogy: this is the intercom handset in your room. The office (server) calls it when
 * something happens; if the line drops, you redial and ask "what did I miss since message 57?".
 */
export function createRealtime(
  store: AppStore,
  makeSocket: (getToken: () => string | null) => HuddleSocket = createBrowserSocket,
) {
  const { dispatch, getState } = store;
  const socket = makeSocket(() => getState().auth.accessToken);
  const myId = () => getState().auth.user?.id;

  let wanted = false;
  let authRetries = 0;
  let reauthing = false;
  const inFlight = new Set<string>();
  const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const watchedPresence = new Set<string>();

  // ---- keeping the socket's token fresh (ADR 0029 amendment) ---------------------------------
  // The server closes a socket when its token expires. Instead of letting that happen every
  // 15 minutes (which would cut a video call), refresh a minute early and hand the new token to
  // the open connection with `auth:refresh`.
  let lastToken: string | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;

  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    const token = getState().auth.accessToken;
    const expiresAt = token ? tokenExpiry(token) : null;
    if (!wanted || !expiresAt) return;
    refreshTimer = setTimeout(
      () => void refreshSession(dispatch),
      Math.max(0, expiresAt - Date.now() - REFRESH_BEFORE_EXPIRY_MS),
    );
  }

  // Any new token (this timer, or a REST call that refreshed after a 401) goes to the socket.
  store.subscribe(() => {
    const token = getState().auth.accessToken;
    if (token === lastToken) return;
    lastToken = token;
    if (token && socket.connected) socket.emit('auth:refresh', { token });
    scheduleRefresh();
  });

  // ---- applying incoming data to the cache ------------------------------------------------

  /** Put a stored message everywhere it shows: history, chat list, chat header. */
  function receive(message: Message, options: { acknowledge: boolean }) {
    dispatch(outboxConfirmed(message.clientMessageId));
    dispatch(
      chatsApi.util.updateQueryData('getMessages', message.chatId, (draft) => {
        insertMessage(draft, message);
      }),
    );
    let inList = false;
    dispatch(
      chatsApi.util.updateQueryData('getChats', undefined, (draft) => {
        inList = applyMessageToChatList(draft, message);
      }),
    );
    // A chat we don't have in the list yet (e.g. the first message of a new chat): refetch it.
    if (!inList) dispatch(api.util.invalidateTags(['Chats']));
    dispatch(
      chatsApi.util.updateQueryData('getChat', message.chatId, (draft) => {
        applyMessageToChat(draft.chat, message);
      }),
    );
    if (message.sender && message.sender.id !== myId()) {
      // Their message arrived, so they have stopped typing.
      dispatch(typingChanged({ chatId: message.chatId, userId: message.sender.id, typing: false }));
      // Tell the sender it reached this device (the "two ticks" receipt).
      if (options.acknowledge) {
        socket.emit('message:delivered', { chatId: message.chatId, seq: message.seq });
      }
    }
  }

  function patchChat(chatId: string, recipe: (chat: import('../api/types').Chat) => void) {
    dispatch(chatsApi.util.updateQueryData('getChat', chatId, (draft) => recipe(draft.chat)));
    dispatch(
      chatsApi.util.updateQueryData('getChats', undefined, (draft) => {
        for (const page of draft.pages) for (const c of page.items) if (c.id === chatId) recipe(c);
      }),
    );
  }

  socket.on('message:new', (message) => receive(message, { acknowledge: true }));

  socket.on('chat:new', () => dispatch(api.util.invalidateTags(['Chats'])));

  socket.on('chat:removed', ({ chatId }) =>
    dispatch(api.util.invalidateTags(['Chats', { type: 'Chat', id: chatId }])),
  );

  socket.on('chat:member_left', ({ chatId }) =>
    dispatch(api.util.invalidateTags(['Chats', { type: 'Chat', id: chatId }])),
  );

  socket.on('receipt', (receipt) =>
    patchChat(receipt.chatId, (chat) => applyReceipt(chat, receipt)),
  );

  socket.on('typing', ({ chatId, userId, typing }) => {
    dispatch(typingChanged({ chatId, userId, typing }));
    const key = `${chatId}:${userId}`;
    clearTimeout(typingTimers.get(key));
    if (typing) {
      typingTimers.set(
        key,
        setTimeout(
          () => dispatch(typingChanged({ chatId, userId, typing: false })),
          TYPING_EXPIRY_MS,
        ),
      );
    }
  });

  socket.on('presence', (info) => dispatch(presenceReceived([info])));

  socket.on('notification:new', () => dispatch(api.util.invalidateTags(['Notifications'])));

  socket.on('friends:changed', () => dispatch(api.util.invalidateTags([...FRIENDSHIP_TAGS])));

  // ---- connection lifecycle ---------------------------------------------------------------

  socket.on('connect', () => {
    authRetries = 0;
    // The handshake just used the current token.
    lastToken = getState().auth.accessToken;
    scheduleRefresh();
    dispatch(connectionChanged('connected'));
    // Sends wait on the server until the socket is set up, so the outbox can go right away.
    flushOutbox();
  });

  // Catch-up waits for the server's "you are in your rooms" signal. Starting it on 'connect'
  // left a gap: a message stored after the catch-up query but before the room join arrived
  // neither way (found in M7, where Redis made the server's setup a little slower).
  socket.on('session:ready', () => {
    void catchUp();
    void fetchPresence([...watchedPresence]);
  });

  socket.on('disconnect', (reason) => {
    dispatch(connectionChanged(wanted ? 'connecting' : 'disconnected'));
    // Socket.IO reconnects by itself after network problems, but NOT when the server closed the
    // connection on purpose. Ours does that when the access token expires: get a new token,
    // then reconnect. (If the session was revoked, the refresh fails and we are logged out.)
    if (reason === 'io server disconnect' && wanted) void reauthenticate();
  });

  socket.on('connect_error', (err) => {
    dispatch(connectionChanged('connecting'));
    // Refused by our auth middleware (expired/missing token): refresh, then try again.
    // Other errors (server down) are retried by Socket.IO itself with backoff.
    if (err.message === 'TOKEN_INVALID' || err.message === 'AUTH_REQUIRED') void reauthenticate();
  });

  async function reauthenticate() {
    if (reauthing || authRetries >= MAX_AUTH_RETRIES) return;
    reauthing = true;
    authRetries += 1;
    const session = await refreshSession(dispatch);
    reauthing = false;
    if (session && wanted) socket.connect();
  }

  /**
   * After any (re)connect: fetch what was missed in every chat whose history is cached, oldest
   * first, page by page, and refetch lists that socket events would otherwise have updated.
   */
  async function catchUp() {
    dispatch(api.util.invalidateTags(['Chats', 'Notifications', ...FRIENDSHIP_TAGS]));
    const chatIds = chatsApi.util.selectCachedArgsForQuery(getState(), 'getMessages');
    for (const chatId of chatIds) {
      let after = maxSeq(chatsApi.endpoints.getMessages.select(chatId)(getState()).data);
      for (;;) {
        const result = await dispatch(
          chatsApi.endpoints.getMessagesAfter.initiate(
            { chatId, after },
            { subscribe: false, forceRefetch: true },
          ),
        );
        if (!result.data) break;
        for (const m of result.data.items) receive(m, { acknowledge: false });
        const last = result.data.items.at(-1);
        if (last) socket.emit('message:delivered', { chatId, seq: last.seq });
        if (!result.data.nextCursor || !last) break;
        after = last.seq;
      }
    }
  }

  // ---- sending ------------------------------------------------------------------------------

  /**
   * Send one outbox item, retrying with the SAME clientMessageId when no ack arrives in time.
   * The server stores it at most once (unique index), so retrying is always safe (ADR 0021).
   */
  async function deliver(clientMessageId: string) {
    if (inFlight.has(clientMessageId)) return;
    const item = getState().chat.outbox[clientMessageId];
    if (!item) return;
    inFlight.add(clientMessageId);
    dispatch(outboxStatus({ clientMessageId, status: 'sending' }));
    try {
      for (let attempt = 1; attempt <= MAX_SEND_ATTEMPTS; attempt += 1) {
        // Offline: stay "sending"; the connect handler flushes the outbox later.
        if (!socket.connected) return;
        try {
          const res = await socket
            .timeout(SEND_TIMEOUT_MS)
            .emitWithAck('message:send', { chatId: item.chatId, clientMessageId, text: item.text });
          if (res.ok) {
            receive(res.message, { acknowledge: false });
          } else {
            // The server refused (not a member, not friends, rate limited...): retrying the
            // same request won't change its mind.
            dispatch(outboxStatus({ clientMessageId, status: 'failed', error: res.error.message }));
          }
          return;
        } catch {
          // No ack within SEND_TIMEOUT_MS: the message may or may not be stored. Try again.
        }
      }
      dispatch(outboxStatus({ clientMessageId, status: 'failed', error: 'Not delivered' }));
    } finally {
      inFlight.delete(clientMessageId);
    }
  }

  function flushOutbox() {
    for (const item of Object.values(getState().chat.outbox)) {
      if (item.status === 'sending') void deliver(item.clientMessageId);
    }
  }

  async function fetchPresence(userIds: string[]) {
    if (!socket.connected || userIds.length === 0) return;
    try {
      const res = await socket.timeout(SEND_TIMEOUT_MS).emitWithAck('presence:get', { userIds });
      if (res.ok) dispatch(presenceReceived(res.items));
    } catch {
      // Presence is a nicety; try again on the next reconnect.
    }
  }

  return {
    socket,

    start() {
      if (wanted) return;
      wanted = true;
      authRetries = 0;
      dispatch(connectionChanged('connecting'));
      socket.connect();
    },

    stop() {
      wanted = false;
      clearTimeout(refreshTimer);
      socket.disconnect();
      dispatch(connectionChanged('disconnected'));
    },

    /** Show the message at once as "sending", then deliver it. */
    sendText(chatId: string, text: string) {
      const clientMessageId = crypto.randomUUID();
      dispatch(
        outboxAdded({
          clientMessageId,
          chatId,
          text,
          createdAt: new Date().toISOString(),
          status: 'sending',
        }),
      );
      void deliver(clientMessageId);
      return clientMessageId;
    },

    retry: (clientMessageId: string) => deliver(clientMessageId),

    /** A stored message that came back from a REST call (image messages). */
    received: (message: Message) => receive(message, { acknowledge: false }),

    setTyping(chatId: string, typing: boolean) {
      if (socket.connected) socket.emit('typing', { chatId, typing });
    },

    /** Mark read up to `seq`: update my own unread count at once, then tell the server. */
    markRead(chatId: string, seq: number) {
      const me = myId();
      if (!me) return;
      patchChat(chatId, (chat) =>
        applyReceipt(chat, { userId: me, lastDeliveredSeq: seq, lastReadSeq: seq }),
      );
      if (socket.connected) socket.emit('message:read', { chatId, seq });
    },

    /** Ask for these users' presence now and after every reconnect. */
    watchPresence(userIds: string[]) {
      const fresh = userIds.filter((id) => !watchedPresence.has(id));
      fresh.forEach((id) => watchedPresence.add(id));
      void fetchPresence(fresh);
    },
  };
}

export type Realtime = ReturnType<typeof createRealtime>;
