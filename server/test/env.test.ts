import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

const valid = {
  MONGO_URL: 'mongodb://localhost:27017/huddle',
  CLIENT_ORIGIN: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  CODE_HASH_SECRET: 'b'.repeat(32),
};

describe('loadEnv', () => {
  it('applies defaults and coerces PORT to a number', () => {
    const env = loadEnv({ ...valid, PORT: '5000' });
    expect(env.PORT).toBe(5000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.EMAIL_PROVIDER).toBe('console');
    expect(env.LOG_LEVEL).toBe('info');
  });

  it('defaults PORT to 4000 when it is not set', () => {
    expect(loadEnv(valid).PORT).toBe(4000);
  });

  it('rejects a missing MONGO_URL with a message naming the variable', () => {
    const { MONGO_URL: _omit, ...rest } = valid;
    expect(() => loadEnv(rest)).toThrow(/MONGO_URL/);
  });

  it('rejects a MONGO_URL that is not a mongodb URI', () => {
    expect(() => loadEnv({ ...valid, MONGO_URL: 'postgres://x' })).toThrow(/MONGO_URL/);
  });

  it('rejects a non-numeric PORT', () => {
    expect(() => loadEnv({ ...valid, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('rejects a CLIENT_ORIGIN that is not a URL', () => {
    expect(() => loadEnv({ ...valid, CLIENT_ORIGIN: 'localhost' })).toThrow(/CLIENT_ORIGIN/);
  });

  it('rejects secrets shorter than 32 characters', () => {
    expect(() => loadEnv({ ...valid, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('rejects using the same value for both secrets', () => {
    expect(() => loadEnv({ ...valid, CODE_HASH_SECRET: valid.JWT_ACCESS_SECRET })).toThrow(
      /CODE_HASH_SECRET/,
    );
  });

  it('requires BREVO_API_KEY when EMAIL_PROVIDER is brevo', () => {
    expect(() => loadEnv({ ...valid, EMAIL_PROVIDER: 'brevo' })).toThrow(/BREVO_API_KEY/);
    expect(loadEnv({ ...valid, EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'k' }).EMAIL_PROVIDER).toBe(
      'brevo',
    );
  });

  it('refuses the console email provider in production', () => {
    expect(() => loadEnv({ ...valid, NODE_ENV: 'production' })).toThrow(/EMAIL_PROVIDER/);
  });

  it('treats empty optional values (as in a copied .env.example) as not set', () => {
    const env = loadEnv({
      ...valid,
      BREVO_API_KEY: '',
      CLOUDINARY_CLOUD_NAME: '',
      CLOUDINARY_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
    });
    expect(env.BREVO_API_KEY).toBeUndefined();
    expect(env.CLOUDINARY_CLOUD_NAME).toBeUndefined();
  });

  it('requires all three Cloudinary variables or none', () => {
    expect(() => loadEnv({ ...valid, CLOUDINARY_CLOUD_NAME: 'demo' })).toThrow(/all three/);
    const env = loadEnv({
      ...valid,
      CLOUDINARY_CLOUD_NAME: 'demo',
      CLOUDINARY_API_KEY: 'key',
      CLOUDINARY_API_SECRET: 'secret',
    });
    expect(env.CLOUDINARY_CLOUD_NAME).toBe('demo');
  });

  it('requires Cloudinary in production', () => {
    expect(() =>
      loadEnv({ ...valid, NODE_ENV: 'production', EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'k' }),
    ).toThrow(/CLOUDINARY/);
  });

  it('calls: public STUN by default, no TURN, and TURN needs both its variables', () => {
    const env = loadEnv({ ...valid, TURN_URLS: '', TURN_SECRET: '' });
    expect(env.STUN_URLS.length).toBeGreaterThan(0);
    expect(env.TURN_URLS).toEqual([]);
    expect(() => loadEnv({ ...valid, TURN_URLS: 'turn:localhost:3478' })).toThrow(/TURN_SECRET/);
    expect(() => loadEnv({ ...valid, TURN_SECRET: 'x'.repeat(32) })).toThrow(/TURN_SECRET/);
  });

  it('calls: splits URL lists and rejects non-STUN/TURN URLs and short secrets', () => {
    const env = loadEnv({
      ...valid,
      TURN_URLS: 'turn:a:3478?transport=udp, turns:a:5349',
      TURN_SECRET: 'x'.repeat(32),
    });
    expect(env.TURN_URLS).toEqual(['turn:a:3478?transport=udp', 'turns:a:5349']);
    expect(() => loadEnv({ ...valid, STUN_URLS: 'https://example.com' })).toThrow(/stun:/);
    expect(() => loadEnv({ ...valid, TURN_URLS: 'turn:a:3478', TURN_SECRET: 'short' })).toThrow(
      /TURN_SECRET/,
    );
  });

  it('Redis is optional; when set it must be a redis:// or rediss:// URL', () => {
    expect(loadEnv({ ...valid, REDIS_URL: '' }).REDIS_URL).toBeUndefined();
    expect(loadEnv({ ...valid, REDIS_URL: 'rediss://user:pw@host:6380' }).REDIS_URL).toBe(
      'rediss://user:pw@host:6380',
    );
    expect(() => loadEnv({ ...valid, REDIS_URL: 'localhost:6379' })).toThrow(/REDIS_URL/);
  });

  it('Cloudflare TURN needs both its variables and excludes coturn', () => {
    const cf = { CLOUDFLARE_TURN_KEY_ID: 'key-id', CLOUDFLARE_TURN_API_TOKEN: 'token' };
    expect(loadEnv({ ...valid, ...cf }).CLOUDFLARE_TURN_KEY_ID).toBe('key-id');
    expect(() => loadEnv({ ...valid, CLOUDFLARE_TURN_KEY_ID: 'key-id' })).toThrow(
      /CLOUDFLARE_TURN_API_TOKEN/,
    );
    const coturn = { TURN_URLS: 'turn:t.example.com:3478', TURN_SECRET: 'c'.repeat(32) };
    expect(() => loadEnv({ ...valid, ...cf, ...coturn })).toThrow(/Choose one TURN setup/);
  });

  it('trusts one proxy hop by default; the count is configurable within 0-5', () => {
    expect(loadEnv(valid).TRUST_PROXY_HOPS).toBe(1);
    expect(loadEnv({ ...valid, TRUST_PROXY_HOPS: '2' }).TRUST_PROXY_HOPS).toBe(2);
    expect(() => loadEnv({ ...valid, TRUST_PROXY_HOPS: '9' })).toThrow(/TRUST_PROXY_HOPS/);
  });
});
