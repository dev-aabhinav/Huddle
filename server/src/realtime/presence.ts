import { randomUUID } from 'node:crypto';
import type { RedisConnections } from '../db/redis.js';

/**
 * Who is online, counted per user across all their tabs and devices.
 *
 * Hostel analogy: the in/out board at the gate. A student with two phones connected is "in" until
 * BOTH disconnect, so we count connections per user, not just a yes/no flag.
 *
 * Two implementations behind one interface (ADR 0029, ADR 0031):
 * - memory: one process. Correct only while the API runs as a single instance.
 * - Redis: shared by every instance, so a user connected to instance A and instance B is
 *   counted once, and goes offline only when the last socket on ANY instance closes.
 */
export interface PresenceStore {
  /** Returns true if this was the user's first connection (they just came online). */
  connect(userId: string, socketId: string): Promise<boolean>;
  /** Returns true if this was the user's last connection (they just went offline). */
  disconnect(userId: string, socketId: string): Promise<boolean>;
  isOnline(userId: string): Promise<boolean>;
  /**
   * Write this instance's open sockets back after the store lost them (Redis restarted
   * empty). Returns the users counted as online again, so their friends can be told.
   */
  restore(entries: { userId: string; socketId: string }[]): Promise<string[]>;
  /** Stop background work (Redis heartbeat). */
  close(): Promise<void>;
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
    // Process memory can't be lost while the process lives: nothing to restore.
    async restore() {
      return [];
    },
    async close() {},
  };
}

export const PRESENCE_HEARTBEAT_TTL_MS = 15_000;
/** How long one instance trusts its answer to "is instance X alive?" before asking Redis again. */
const ALIVE_CACHE_MS = 2_000;

/**
 * Presence in Redis, shared by every API instance.
 *
 *   <ns>:presence:<userId>    hash   socketId -> instanceId   (one field per open socket)
 *   <ns>:instance:<instanceId> string, expires after 15 s     (refreshed every 5 s)
 * (`<ns>` is the namespace, "huddle" by default.)
 *
 * Counting: adding a field and reading the count run in one MULTI (a transaction: Redis runs the
 * commands back to back, nothing from another client in between), so when two instances add a
 * user's first two sockets at the same moment, exactly one of them sees "1" and announces
 * "online".
 *
 * Crashes: an instance that dies never runs its disconnect handlers, so its sockets would stay in
 * the hashes forever ("online" for good). Each instance therefore keeps a heartbeat key with a
 * short expiry. Before counting, entries that belong to an instance whose heartbeat has expired
 * are removed. Hostel analogy: a block whose warden stopped signing the register every few
 * minutes is assumed empty, and its names are wiped from the in/out board.
 */
export function createRedisPresence(
  conn: Pick<RedisConnections, 'client' | 'namespace'>,
  options: { instanceId?: string; heartbeatTtlMs?: number } = {},
): PresenceStore & { instanceId: string } {
  const redis = conn.client;
  const instanceId = options.instanceId ?? randomUUID();
  const ttl = options.heartbeatTtlMs ?? PRESENCE_HEARTBEAT_TTL_MS;
  const userKey = (userId: string) => `${conn.namespace}:presence:${userId}`;
  const instanceKey = (id: string) => `${conn.namespace}:instance:${id}`;
  const aliveCache = new Map<string, { alive: boolean; until: number }>();

  const beat = () => redis.set(instanceKey(instanceId), '1', 'PX', ttl);
  // Refresh three times per TTL, so one slow refresh doesn't make this instance look dead.
  const heartbeat = setInterval(() => {
    beat().catch(() => undefined); // a Redis error is logged by the connection's error listener
  }, ttl / 3);
  heartbeat.unref();
  const started = beat();

  async function isInstanceAlive(id: string): Promise<boolean> {
    if (id === instanceId) return true;
    const cached = aliveCache.get(id);
    if (cached && cached.until > Date.now()) return cached.alive;
    const alive = (await redis.exists(instanceKey(id))) === 1;
    aliveCache.set(id, { alive, until: Date.now() + ALIVE_CACHE_MS });
    return alive;
  }

  /** Remove sockets of dead instances; returns how many live sockets remain. */
  async function prune(userId: string): Promise<number> {
    const entries = Object.entries(await redis.hgetall(userKey(userId)));
    const dead: string[] = [];
    for (const [socketId, owner] of entries) {
      if (!(await isInstanceAlive(owner))) dead.push(socketId);
    }
    if (dead.length > 0) await redis.hdel(userKey(userId), ...dead);
    return entries.length - dead.length;
  }

  /** Run MULTI and return each command's result (ioredis gives [error, result] pairs). */
  async function transaction(
    build: (m: ReturnType<RedisConnections['client']['multi']>) => void,
  ): Promise<unknown[]> {
    const m = redis.multi();
    build(m);
    const results = (await m.exec()) ?? [];
    return results.map(([err, value]) => {
      if (err) throw err;
      return value;
    });
  }

  return {
    instanceId,
    async connect(userId, socketId) {
      await started;
      await prune(userId);
      const [, count] = await transaction((m) =>
        m.hset(userKey(userId), socketId, instanceId).hlen(userKey(userId)),
      );
      return count === 1;
    },
    async disconnect(userId, socketId) {
      await prune(userId);
      const [removed, count] = await transaction((m) =>
        m.hdel(userKey(userId), socketId).hlen(userKey(userId)),
      );
      return removed === 1 && count === 0;
    },
    async isOnline(userId) {
      return (await prune(userId)) > 0;
    },
    async restore(entries) {
      // Heartbeat FIRST: until it exists, other instances would see these entries as belonging
      // to a dead instance and prune them straight away.
      await beat();
      const online = new Set<string>();
      for (const { userId, socketId } of entries) {
        const [, count] = await transaction((m) =>
          m.hset(userKey(userId), socketId, instanceId).hlen(userKey(userId)),
        );
        if (count === 1) online.add(userId);
      }
      return [...online];
    },
    async close() {
      clearInterval(heartbeat);
      // Announce "this instance is gone" right away instead of waiting for the expiry.
      await redis.del(instanceKey(instanceId)).catch(() => undefined);
    },
  };
}
