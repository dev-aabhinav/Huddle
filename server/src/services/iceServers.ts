import { createHmac } from 'node:crypto';
import type { Env } from '../config/env.js';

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
