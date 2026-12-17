import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { PresenceInfo } from '../../realtime/events';
import { loggedOut } from '../auth/authSlice';

/** A message the user sent that the server has not confirmed yet (ADR 0021, step 1). */
export interface OutboxItem {
  clientMessageId: string;
  chatId: string;
  text: string;
  createdAt: string;
  status: 'sending' | 'failed';
  error?: string;
}

/**
 * Real-time state that is not server data: whether the socket is connected, who is online, who
 * is typing, and messages still on their way. Server data (chats, messages) lives in the RTK Query
 * cache and is patched by the socket handlers.
 */
export interface ChatState {
  connection: 'disconnected' | 'connecting' | 'connected';
  presence: Record<string, { online: boolean; lastSeenAt: string | null }>;
  /** chatId → ids of users typing there right now. */
  typing: Record<string, string[]>;
  /** clientMessageId → pending message. */
  outbox: Record<string, OutboxItem>;
}

const initialState: ChatState = {
  connection: 'disconnected',
  presence: {},
  typing: {},
  outbox: {},
};

export const chatSlice = createSlice({
  name: 'chat',
  initialState,
  reducers: {
    connectionChanged(state, action: PayloadAction<ChatState['connection']>) {
      state.connection = action.payload;
    },
    presenceReceived(state, action: PayloadAction<PresenceInfo[]>) {
      for (const p of action.payload) {
        state.presence[p.userId] = { online: p.online, lastSeenAt: p.lastSeenAt };
      }
    },
    typingChanged(
      state,
      action: PayloadAction<{ chatId: string; userId: string; typing: boolean }>,
    ) {
      const { chatId, userId, typing } = action.payload;
      const others = (state.typing[chatId] ?? []).filter((id) => id !== userId);
      state.typing[chatId] = typing ? [...others, userId] : others;
    },
    outboxAdded(state, action: PayloadAction<OutboxItem>) {
      state.outbox[action.payload.clientMessageId] = action.payload;
    },
    outboxStatus(
      state,
      action: PayloadAction<{
        clientMessageId: string;
        status: OutboxItem['status'];
        error?: string;
      }>,
    ) {
      const item = state.outbox[action.payload.clientMessageId];
      if (!item) return;
      item.status = action.payload.status;
      item.error = action.payload.error;
    },
    /** The server stored it: it now lives in the messages cache instead. */
    outboxConfirmed(state, action: PayloadAction<string>) {
      delete state.outbox[action.payload];
    },
  },
  // Logging out forgets everything, including unsent messages (they belong to that account).
  extraReducers: (builder) => {
    builder.addCase(loggedOut, () => initialState);
  },
});

export const {
  connectionChanged,
  presenceReceived,
  typingChanged,
  outboxAdded,
  outboxStatus,
  outboxConfirmed,
} = chatSlice.actions;
