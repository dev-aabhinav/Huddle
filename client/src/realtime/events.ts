import type { AppNotification, Chat, Message } from '../api/types';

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
}
