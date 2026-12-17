import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import type { Logger } from '../lib/logger.js';

/** The shape `new RTCPeerConnection({ iceServers })` takes in the browser. */
export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/**
 * ICE servers for one user (ADR 0009).
 *
 * Hostel analogy: STUN is asking someone outside "what does my window look like from the
 * street?" (your public address). TURN is passing notes through the warden when the two windows
 * can't see each other: it works everywhere, but every note goes through the warden's hands, so
 * it costs bandwidth and needs a password.
 *
 * TURN uses coturn's "REST API" scheme (time-limited credentials), so no long-lived TURN password
 * ever reaches a browser:
 *   username   = "<unix expiry time>:<user id>"
 *   credential = base64(HMAC-SHA1(TURN_SECRET, username))
 * The TURN server knows the same secret, recomputes the HMAC, and refuses expired usernames.
 * A stolen pair works only until it expires (TURN_TTL_SECONDS).
 */
export function iceServersFor(
  env: Pick<Env, 'STUN_URLS' | 'TURN_URLS' | 'TURN_SECRET' | 'TURN_TTL_SECONDS'>,
  userId: string,
  now = Date.now(),
): { iceServers: IceServer[]; ttlSeconds: number } {
  const iceServers: IceServer[] = [];
  if (env.STUN_URLS.length > 0) iceServers.push({ urls: env.STUN_URLS });
  if (env.TURN_URLS.length > 0 && env.TURN_SECRET) {
    const expiry = Math.floor(now / 1000) + env.TURN_TTL_SECONDS;
    const username = `${expiry}:${userId}`;
    const credential = createHmac('sha1', env.TURN_SECRET).update(username).digest('base64');
    iceServers.push({ urls: env.TURN_URLS, username, credential });
  }
  return { iceServers, ttlSeconds: env.TURN_TTL_SECONDS };
}

// ---------------------------------------------------------------------------------------------
// Cloudflare Realtime TURN (production, ADR 0009)
// ---------------------------------------------------------------------------------------------

const CLOUDFLARE_TURN_API = 'https://rtc.live.cloudflare.com/v1/turn/keys';

/** Never trust a third-party response's shape: check it before handing it to browsers. */
const cloudflareServer = z.object({
  urls: z.union([z.string(), z.array(z.string())]),
  username: z.string().optional(),
  credential: z.string().optional(),
});
const cloudflareResponse = z.object({
  iceServers: z.union([cloudflareServer, z.array(cloudflareServer)]),
});

/**
 * Asks Cloudflare for short-lived credentials (the API token stays on the server). Cloudflare
 * also lists URLs on port 53 (the DNS port, which some networks allow when nothing else gets
 * through), but browsers time out on them, which only slows call setup down: they are dropped.
 */
async function cloudflareIceServers(
  keyId: string,
  apiToken: string,
  ttlSeconds: number,
  fetchFn: typeof fetch,
): Promise<IceServer[]> {
  const res = await fetchFn(
    `${CLOUDFLARE_TURN_API}/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: ttlSeconds }),
      // A call should not wait long for a relay it may not even need.
      signal: AbortSignal.timeout(5_000),
    },
  );
  if (!res.ok) throw new Error(`Cloudflare TURN answered ${res.status}`);
  const parsed = cloudflareResponse.parse(await res.json());
  const list = Array.isArray(parsed.iceServers) ? parsed.iceServers : [parsed.iceServers];
  return list
    .map((server) => ({
      ...server,
      urls: (Array.isArray(server.urls) ? server.urls : [server.urls]).filter(
        (url) => !/:53(\?|$)/.test(url),
      ),
    }))
    .filter((server) => server.urls.length > 0);
}

export type IceServerProvider = (
  userId: string,
) => Promise<{ iceServers: IceServer[]; ttlSeconds: number }>;

/**
 * Picks the TURN setup from the environment: Cloudflare, coturn (shared secret) or none
 * (STUN only). If Cloudflare fails, users still get STUN: calls between ordinary networks keep
 * working, and the warning in the log says why strict networks can't connect.
 */
export function createIceServerProvider(
  env: Pick<
    Env,
    | 'STUN_URLS'
    | 'TURN_URLS'
    | 'TURN_SECRET'
    | 'TURN_TTL_SECONDS'
    | 'CLOUDFLARE_TURN_KEY_ID'
    | 'CLOUDFLARE_TURN_API_TOKEN'
  >,
  logger: Logger,
  fetchFn: typeof fetch = fetch,
): IceServerProvider {
  const { CLOUDFLARE_TURN_KEY_ID: keyId, CLOUDFLARE_TURN_API_TOKEN: apiToken } = env;
  if (!keyId || !apiToken) return async (userId) => iceServersFor(env, userId);

  return async () => {
    const stun: IceServer[] = env.STUN_URLS.length > 0 ? [{ urls: env.STUN_URLS }] : [];
    try {
      const turn = await cloudflareIceServers(keyId, apiToken, env.TURN_TTL_SECONDS, fetchFn);
      return { iceServers: [...stun, ...turn], ttlSeconds: env.TURN_TTL_SECONDS };
    } catch (err) {
      logger.warn({ err }, 'Cloudflare TURN credentials failed; handing out STUN only');
      return { iceServers: stun, ttlSeconds: env.TURN_TTL_SECONDS };
    }
  };
}
