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
}

/** Data Socket.IO keeps on each socket (set by the auth middleware). */
export interface SocketData {
  userId: string;
}

export const userRoom = (userId: string) => `user:${userId}`;
export const chatRoom = (chatId: string) => `chat:${chatId}`;
