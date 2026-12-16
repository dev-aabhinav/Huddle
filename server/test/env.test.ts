import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';

const valid = {
  MONGO_URL: 'mongodb://localhost:27017/huddle',
  CLIENT_ORIGIN: 'http://localhost:5173',
};

describe('loadEnv', () => {
  it('applies defaults and coerces PORT to a number', () => {
    const env = loadEnv({ ...valid, PORT: '5000' });
    expect(env.PORT).toBe(5000);
    expect(env.NODE_ENV).toBe('development');
  });

  it('defaults PORT to 4000 when it is not set', () => {
    expect(loadEnv(valid).PORT).toBe(4000);
  });

  it('rejects a missing MONGO_URL with a message naming the variable', () => {
    expect(() => loadEnv({ CLIENT_ORIGIN: valid.CLIENT_ORIGIN })).toThrow(/MONGO_URL/);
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
});
