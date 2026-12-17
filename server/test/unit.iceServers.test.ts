import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../src/lib/logger.js';
import { createIceServerProvider } from '../src/services/iceServers.js';

/**
 * The Cloudflare TURN path (ADR 0009), with a fake fetch: no network, no account needed. What
 * Cloudflare really answers is checked once against the live service when the account exists
 * (docs/DEPLOYMENT.md).
 */
const env = {
  STUN_URLS: ['stun:stun.example.com:3478'],
  TURN_URLS: [],
  TURN_SECRET: undefined,
  TURN_TTL_SECONDS: 3600,
  CLOUDFLARE_TURN_KEY_ID: 'my-key-id',
  CLOUDFLARE_TURN_API_TOKEN: 'my-api-token',
};
const silent = createLogger({ level: 'silent' });

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (..._args: Parameters<typeof fetch>) =>
    Response.json(body, { status }),
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe('ICE servers from Cloudflare', () => {
  it('asks with the API token and the TTL, and keeps the token off the response', async () => {
    const fetchFn = fakeFetch(201, {
      iceServers: [
        { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
        {
          urls: [
            'turn:turn.cloudflare.com:3478?transport=udp',
            'turn:turn.cloudflare.com:53?transport=udp',
            'turns:turn.cloudflare.com:5349?transport=tcp',
          ],
          username: 'short-lived-user',
          credential: 'short-lived-pass',
        },
      ],
    });
    const result = await createIceServerProvider(env, silent, fetchFn)('user1');

    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(
      'https://rtc.live.cloudflare.com/v1/turn/keys/my-key-id/credentials/generate-ice-servers',
    );
    expect(init).toMatchObject({ method: 'POST', body: JSON.stringify({ ttl: 3600 }) });
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer my-api-token');

    expect(result.ttlSeconds).toBe(3600);
    expect(result.iceServers).toEqual([
      { urls: ['stun:stun.example.com:3478'] },
      { urls: ['stun:stun.cloudflare.com:3478'] }, // port 53 dropped
      {
        urls: [
          'turn:turn.cloudflare.com:3478?transport=udp',
          'turns:turn.cloudflare.com:5349?transport=tcp', // 5349 is kept: only port 53 goes
        ],
        username: 'short-lived-user',
        credential: 'short-lived-pass',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('my-api-token');
  });

  it('accepts the single-object response shape too', async () => {
    const fetchFn = fakeFetch(200, {
      iceServers: { urls: 'turn:turn.cloudflare.com:3478', username: 'u', credential: 'c' },
    });
    const { iceServers } = await createIceServerProvider(env, silent, fetchFn)('user1');
    expect(iceServers[1]).toEqual({
      urls: ['turn:turn.cloudflare.com:3478'],
      username: 'u',
      credential: 'c',
    });
  });

  it('falls back to STUN only when Cloudflare fails or answers something unexpected', async () => {
    for (const fetchFn of [
      fakeFetch(401, { error: 'bad token' }),
      fakeFetch(200, { something: 'else' }),
      vi.fn(async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch,
    ]) {
      const { iceServers } = await createIceServerProvider(env, silent, fetchFn)('user1');
      expect(iceServers).toEqual([{ urls: ['stun:stun.example.com:3478'] }]);
    }
  });

  it('without Cloudflare settings, uses the coturn/STUN setup and never calls out', async () => {
    const fetchFn = fakeFetch(200, {});
    const provider = createIceServerProvider(
      { ...env, CLOUDFLARE_TURN_KEY_ID: undefined, CLOUDFLARE_TURN_API_TOKEN: undefined },
      silent,
      fetchFn,
    );
    expect((await provider('user1')).iceServers).toEqual([
      { urls: ['stun:stun.example.com:3478'] },
    ]);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
