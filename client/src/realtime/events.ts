import type {
  AppNotification,
  CallEndReason,
  CallKind,
  CallRecord,
  CallStatus,
  Chat,
  Message,
  SignalData,
} from '../api/types';

/**
 * The Socket.IO events, mirroring server/src/realtime/events.ts (and docs/SOCKET_EVENTS.md).
 * Typed so `socket.on('message:new', (m) => ...)` knows `m` is a Message.
 */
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

export interface ServerToClientEvents {
  'message:new': (message: Message) => void;
  'chat:new': (chat: Chat) => void;
  'chat:removed': (data: { chatId: string }) => void;
  'chat:member_left': (data: { chatId: string; userId: string }) => void;
  receipt: (receipt: Receipt) => void;
  typing: (data: { chatId: string; userId: string; typing: boolean }) => void;
  presence: (info: PresenceInfo) => void;
  'notification:new': (notification: AppNotification) => void;
  'friends:changed': () => void;
  /**
   * This socket is now in all its rooms. Sent once per connection, after setup. The client
   * starts its catch-up only now: anything stored before the catch-up query is in its answer,
   * anything stored after the room join is broadcast to it, so nothing falls in between.
   */
  'session:ready': () => void;
  'call:incoming': (call: CallRecord) => void;
  'call:accepted': (data: { callId: string }) => void;
  'call:ended': (data: { callId: string; status: CallStatus; reason: CallEndReason }) => void;
  'call:signal': (data: { callId: string; data: SignalData }) => void;
}

export interface ClientToServerEvents {
  'message:send': (
    data: { chatId: string; clientMessageId: string; text: string },
    ack: (res: Ack<{ message: Message }>) => void,
  ) => void;
  'message:delivered': (data: { chatId: string; seq: number }) => void;
  'message:read': (data: { chatId: string; seq: number }, ack?: (res: Ack) => void) => void;
  typing: (data: { chatId: string; typing: boolean }) => void;
  'presence:get': (
    data: { userIds: string[] },
    ack: (res: Ack<{ items: PresenceInfo[] }>) => void,
  ) => void;
  'auth:refresh': (
    data: { token: string },
    ack?: (res: Ack<{ expiresAt: string }>) => void,
  ) => void;
  'call:invite': (
    data: { calleeId: string; kind: CallKind },
    ack: (res: Ack<{ call: CallRecord }>) => void,
  ) => void;
  'call:accept': (data: { callId: string }, ack?: (res: Ack) => void) => void;
  'call:decline': (data: { callId: string }, ack?: (res: Ack) => void) => void;
  'call:hangup': (data: { callId: string }, ack?: (res: Ack) => void) => void;
  'call:signal': (data: { callId: string; data: SignalData }) => void;
}
