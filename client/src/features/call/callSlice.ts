import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { CallKind, UserSummary } from '../../api/types';
import { loggedOut } from '../auth/authSlice';

/**
 * - ringing: outgoing ("Calling…") or incoming ("… is calling")
 * - connecting: answered; the two browsers are setting up WebRTC
 * - connected: media is flowing
 * - ended: over; the overlay shows why for a moment, then clears
 */
export type CallPhase = 'ringing' | 'connecting' | 'connected' | 'ended';

export interface ActiveCall {
  /** null for a moment: an outgoing call before the server has answered the invite. */
  id: string | null;
  kind: CallKind;
  direction: 'outgoing' | 'incoming';
  peer: UserSummary | null;
  phase: CallPhase;
  /** Shown when phase is 'ended' (e.g. "No answer", "They are offline right now"). */
  endedMessage?: string;
  muted: boolean;
  cameraOff: boolean;
  /** When media started flowing (ISO), for the call timer. */
  connectedAt?: string;
}

/**
 * Plain, serialisable call state for the UI. The things that are NOT serialisable (the
 * RTCPeerConnection and the MediaStreams) live in the call manager (calls/callManager.ts).
 */
export interface CallState {
  current: ActiveCall | null;
}

const initialState: CallState = { current: null };

export const callSlice = createSlice({
  name: 'call',
  initialState,
  reducers: {
    callStarted(state, action: PayloadAction<ActiveCall>) {
      state.current = action.payload;
    },
    callUpdated(state, action: PayloadAction<Partial<ActiveCall>>) {
      if (state.current) Object.assign(state.current, action.payload);
    },
    callCleared(state) {
      state.current = null;
    },
  },
  extraReducers: (builder) => {
    builder.addCase(loggedOut, () => initialState);
  },
});

export const { callStarted, callUpdated, callCleared } = callSlice.actions;
