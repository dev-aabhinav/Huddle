/**
 * Who is online, counted per user across all their tabs and devices.
 *
 * Hostel analogy: the in/out board at the gate. A student with two phones connected is "in" until
 * BOTH disconnect, so we count connections per user, not just a yes/no flag.
 *
 * This version lives in one process's memory, which is correct only while the API runs as a
 * single instance. With several instances (M7), each would see only its own connections; the
 * counts then move to Redis behind this same interface (ADR 0029).
 */
export interface PresenceStore {
  /** Returns true if this was the user's first connection (they just came online). */
  connect(userId: string, socketId: string): Promise<boolean>;
  /** Returns true if this was the user's last connection (they just went offline). */
  disconnect(userId: string, socketId: string): Promise<boolean>;
  isOnline(userId: string): Promise<boolean>;
}

export function createMemoryPresence(): PresenceStore {
  const sockets = new Map<string, Set<string>>();
  return {
    async connect(userId, socketId) {
      const set = sockets.get(userId) ?? new Set<string>();
      set.add(socketId);
      sockets.set(userId, set);
      return set.size === 1;
    },
    async disconnect(userId, socketId) {
      const set = sockets.get(userId);
      if (!set?.delete(socketId)) return false;
      if (set.size > 0) return false;
      sockets.delete(userId);
      return true;
    },
    async isOnline(userId) {
      return (sockets.get(userId)?.size ?? 0) > 0;
    },
  };
}
