import type { CallEndReason, CallView, SignalData } from '../services/calls.js';
import type { ChatView, MessageView } from '../services/chats.js';
import type { NotificationView } from '../services/notifications.js';

/**
 * Every Socket.IO event, with its payload types, in one place (documented in docs/SOCKET_EVENTS.md).
 * Socket.IO's TypeScript generics use these maps, so a misspelt event name or a wrong payload is a
 * compile error on the server, and the client copies the same shapes.
 */

/** Reply to an event that asked for an acknowledgement. */
export type Ack<T extends object = object> =
  ({ ok: true } & T) | { ok: false; error: { code: string; message: string } };

export interface Receipt {
  chatId: string;
  userId: string;
  lastDeliveredSeq: number;
  lastReadSeq: number;
}

export interface PresenceInfo {
  userId: string;
  online: boolean;
  lastSeenAt: string | null;
}

/** Server → client. */
export interface ServerToClientEvents {
  /** A message was stored in a chat you belong to (also sent to the sender's other tabs). */
  'message:new': (message: MessageView) => void;
  /** You were added to a chat (a new direct chat or group). */
  'chat:new': (chat: ChatView) => void;
  /** You left a chat or it was deleted: forget it. */
  'chat:removed': (data: { chatId: string }) => void;
  /** Someone left a group you are in. */
  'chat:member_left': (data: { chatId: string; userId: string }) => void;
  /** A member's delivered/read position moved forward. */
  receipt: (receipt: Receipt) => void;
  typing: (data: { chatId: string; userId: string; typing: boolean }) => void;
  /** A friend came online or went offline. */
  presence: (info: PresenceInfo) => void;
  'notification:new': (notification: NotificationView) => void;
  /** Your friend list or requests changed (request sent, accepted, removed...): refetch them. */
  'friends:changed': () => void;
  /**
   * This socket is now in all its rooms. Sent once per connection, after setup. The client
   * starts its catch-up only now: anything stored before the catch-up query is in its answer,
   * anything stored after the room join is broadcast to it, so nothing falls in between.
   */
  'session:ready': () => void;

  // --- Calls (ADR 0008, ADR 0030) ---
  /** Someone is calling you: sent to every one of your tabs/devices, so they all ring. */
  'call:incoming': (call: CallView) => void;
  /** The callee answered (sent to the calling tab only): create the WebRTC offer now. */
  'call:accepted': (data: { callId: string }) => void;
  /** The call is over (or, on your other tabs, was answered elsewhere): stop ringing / hang up. */
  'call:ended': (data: {
    callId: string;
    status: CallView['status'];
    reason: CallEndReason;
  }) => void;
  /** WebRTC setup data from the other side (SDP offer/answer or an ICE candidate). */
  'call:signal': (data: { callId: string; data: SignalData }) => void;
}

/** Client → server. Functions with an `ack` parameter must be called with a callback. */
export interface ClientToServerEvents {
  'message:send': (
    data: { chatId: string; clientMessageId: string; text: string },
    ack: (res: Ack<{ message: MessageView }>) => void,
  ) => void;
  'message:delivered': (data: { chatId: string; seq: number }) => void;
  'message:read': (data: { chatId: string; seq: number }, ack?: (res: Ack) => void) => void;
  typing: (data: { chatId: string; typing: boolean }) => void;
  'presence:get': (
    data: { userIds: string[] },
    ack: (res: Ack<{ items: PresenceInfo[] }>) => void,
  ) => void;

  /**
   * A fresh access token for this connection, so it isn't closed when the old one expires
   * (ADR 0029 amendment). Must be the same user.
   */
  'auth:refresh': (
    data: { token: string },
    ack?: (res: Ack<{ expiresAt: string }>) => void,
  ) => void;

  // --- Calls ---
  'call:invite': (
    data: { calleeId: string; kind: CallView['kind'] },
    ack: (res: Ack<{ call: CallView }>) => void,
  ) => void;
  'call:accept': (data: { callId: string }, ack?: (res: Ack) => void) => void;
  'call:decline': (data: { callId: string }, ack?: (res: Ack) => void) => void;
  /** Caller cancelling while it rings, or either side hanging up. */
  'call:hangup': (data: { callId: string }, ack?: (res: Ack) => void) => void;
  /** Relayed as-is to the other device of an ongoing call. */
  'call:signal': (data: { callId: string; data: SignalData }) => void;
}

/** Data Socket.IO keeps on each socket (set by the auth middleware). */
export interface SocketData {
  userId: string;
  /** When the access token this socket proved itself with expires (ms since 1970). */
  expiresAt: number;
}

export const userRoom = (userId: string) => `user:${userId}`;
export const chatRoom = (chatId: string) => `chat:${chatId}`;
