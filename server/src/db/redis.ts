import { Redis } from 'ioredis';
import type { Logger } from '../lib/logger.js';

/**
 * Redis connections for one API process (ADR 0007, ADR 0031).
 *
 * Hostel analogy: Redis is the line that connects the intercoms of two hostel blocks. A
 * message spoken into block A's intercom also comes out in block B, and both blocks share one
 * in/out board.
 *
 * Two connections, because a Redis connection that has SUBSCRIBEd to a channel can do nothing
 * else (the protocol switches it to "listen only"):
 *   - `client`: normal commands (presence, rate-limit counters) and PUBLISH for the adapter
 *   - `subscriber`: only receives the adapter's pub/sub messages
 */
export interface RedisConnections {
  client: Redis;
  subscriber: Redis;
  /**
   * Start of every key and pub/sub channel we use ("huddle" by default). Pub/sub channels are
   * global to a Redis server, so two apps (or two parallel test files) sharing one Redis need
   * different namespaces or they would hear each other's broadcasts.
   */
  namespace: string;
  close(): Promise<void>;
}

export async function connectRedis(
  url: string,
  logger: Logger,
  namespace = 'huddle',
): Promise<RedisConnections> {
  const options = {
    // Fail a command after 3 reconnect attempts instead of queueing it forever while Redis is
    // down: a rate-limit check should error (and be handled), not hang the request.
    maxRetriesPerRequest: 3,
    // While disconnected, fail commands AT ONCE instead of queueing them until Redis is back.
    // Every caller has a fallback (limits fail open, presence errors are caught), so a user's
    // message should not wait seconds for a dead dependency (measured in M7, ADR 0031).
    enableOfflineQueue: false,
    // Reconnect with a growing delay, capped at 2 s.
    retryStrategy: (times: number) => Math.min(times * 200, 2_000),
    // Don't connect in the constructor; connect() below waits for it, so a wrong URL fails at
    // startup instead of on the first request.
    lazyConnect: true,
  };
  const client = new Redis(url, options);
  const subscriber = new Redis(url, options);
  for (const [name, conn] of [
    ['client', client],
    ['subscriber', subscriber],
  ] as const) {
    // Without an 'error' listener, ioredis prints every reconnect error as unhandled.
    conn.on('error', (err) => logger.warn({ err, conn: name }, 'Redis connection error'));
  }
  await Promise.all([client.connect(), subscriber.connect()]);
  return {
    client,
    subscriber,
    namespace,
    async close() {
      // quit() sends QUIT and waits for pending replies, unlike disconnect().
      await Promise.allSettled([client.quit(), subscriber.quit()]);
    },
  };
}

/** For the readiness check: a real round trip, like pingMongo. */
export async function pingRedis(client: Redis): Promise<boolean> {
  try {
    return (await client.ping()) === 'PONG';
  } catch {
    return false;
  }
}
