import type { Server } from 'socket.io';
import {
  chatRoom,
  userRoom,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SocketData,
} from './events.js';

export type IoServer = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;
type EventName = keyof ServerToClientEvents;
type Args<E extends EventName> = Parameters<ServerToClientEvents[E]>;

/**
 * The bridge from services to Socket.IO. Services (chats, notifications, friends) say "tell these
 * users X" without knowing about sockets; the hub turns that into room emits.
 *
 * Until a Socket.IO server is attached (always, in REST-only tests), every call is a no-op, so the
 * services work the same with or without real-time.
 *
 * Rooms (ADR 0006): every socket joins `user:<id>` (all of a user's tabs and devices) and
 * `chat:<id>` for each chat it belongs to. With the Redis adapter (M7), the same calls reach
 * sockets on every server instance; that is why membership changes use socketsJoin/socketsLeave
 * on rooms instead of looping over local socket objects.
 */
export function createHub() {
  let io: IoServer | null = null;

  return {
    attach(server: IoServer) {
      io = server;
    },

    toUsers<E extends EventName>(userIds: string[], event: E, ...args: Args<E>) {
      if (!io || userIds.length === 0) return;
      io.to(userIds.map(userRoom)).emit(event, ...args);
    },

    toChat<E extends EventName>(chatId: string, event: E, ...args: Args<E>) {
      io?.to(chatRoom(chatId)).emit(event, ...args);
    },

    /** Put every connected socket of these users into the chat's room (new chat, new member). */
    joinChat(userIds: string[], chatId: string) {
      if (!io || userIds.length === 0) return;
      io.in(userIds.map(userRoom)).socketsJoin(chatRoom(chatId));
    },

    leaveChat(userIds: string[], chatId: string) {
      if (!io || userIds.length === 0) return;
      io.in(userIds.map(userRoom)).socketsLeave(chatRoom(chatId));
    },

    /** Emit to one socket (a call's other device). Works across instances with the Redis adapter. */
    toSocket<E extends EventName>(socketId: string, event: E, ...args: Args<E>) {
      io?.to(socketId).emit(event, ...args);
    },

    /** Emit to all of a user's sockets except one (the tab that answered a call). */
    toUserExcept<E extends EventName>(
      userId: string,
      exceptSocketId: string,
      event: E,
      ...args: Args<E>
    ) {
      io?.to(userRoom(userId))
        .except(exceptSocketId)
        .emit(event, ...args);
    },

    /**
     * Is this socket still connected (on any instance)? Every socket is automatically in a room
     * named after its own id, so we ask for the sockets in that room. Used to spot calls whose
     * device is gone, e.g. after a server crash left a call marked "ongoing".
     */
    async socketAlive(socketId: string): Promise<boolean> {
      if (!io) return false;
      return (await io.in(socketId).fetchSockets()).length > 0;
    },

    /** Does this user have at least one open socket (on any instance)? */
    async userConnected(userId: string): Promise<boolean> {
      if (!io) return false;
      return (await io.in(userRoom(userId)).fetchSockets()).length > 0;
    },

    /**
     * Close every socket of a user. Called when all their sessions are revoked (log out
     * everywhere, password change or reset, account deletion), so an open tab stops receiving
     * messages at once instead of when its access token would have expired.
     */
    disconnectUser(userId: string) {
      io?.in(userRoom(userId)).disconnectSockets(true);
    },
  };
}

export type Hub = ReturnType<typeof createHub>;
