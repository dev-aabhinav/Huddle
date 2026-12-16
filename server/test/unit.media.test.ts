import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { detectImageType } from '../src/lib/imageType.js';
import { createImageUrls } from '../src/services/media/urls.js';
import { decodeCursor, encodeCursor, toPage } from '../src/lib/cursor.js';
import { escapeRegex } from '../src/lib/regex.js';
import { buildSearchTerms } from '../src/models/User.js';

describe('detectImageType (magic bytes)', () => {
  it('recognises JPEG, PNG, GIF and WebP signatures', () => {
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe('jpeg');
    expect(detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(
      'png',
    );
    expect(detectImageType(Buffer.from('GIF89a......'))).toBe('gif');
    expect(
      detectImageType(
        Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]),
      ),
    ).toBe('webp');
  });

  it('rejects other content, including empty and truncated files', () => {
    expect(detectImageType(Buffer.from('<svg></svg>'))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
    expect(detectImageType(Buffer.from([0x89, 0x50]))).toBeNull();
    expect(detectImageType(Buffer.from('RIFF0000WAVE'))).toBeNull();
  });
});

describe('image URLs', () => {
  it('builds a transformed Cloudinary URL per variant', () => {
    const images = createImageUrls('demo');
    expect(images.url('huddle/avatars/abc', 'feed')).toBe(
      'https://res.cloudinary.com/demo/image/upload/c_limit,w_1080,f_auto,q_auto/huddle/avatars/abc',
    );
  });

  it('returns null without a cloud name or public id', () => {
    expect(createImageUrls(undefined).avatar('x')).toBeNull();
    expect(createImageUrls('demo').avatar(null)).toBeNull();
  });
});

describe('cursor helpers', () => {
  it('round-trips a cursor', () => {
    const schema = z.object({ u: z.string() });
    expect(decodeCursor(encodeCursor({ u: 'alice' }), schema)).toEqual({ u: 'alice' });
  });

  it('rejects cursors that do not match the expected shape', () => {
    const schema = z.object({ u: z.string() });
    expect(() => decodeCursor(encodeCursor({ u: 5 }), schema)).toThrow(/cursor/i);
    expect(() => decodeCursor('%%%', schema)).toThrow(/cursor/i);
  });

  it('toPage uses the extra row to decide if there is a next page', () => {
    expect(toPage([1, 2, 3], 2, (n) => n)).toEqual({ items: [1, 2], nextCursor: encodeCursor(2) });
    expect(toPage([1, 2], 2, (n) => n)).toEqual({ items: [1, 2], nextCursor: null });
  });
});

describe('search helpers', () => {
  it('escapeRegex neutralises special characters', () => {
    expect(new RegExp(`^${escapeRegex('a.*')}`).test('abc')).toBe(false);
    expect(new RegExp(`^${escapeRegex('a.*')}`).test('a.*x')).toBe(true);
  });

  it('buildSearchTerms splits the name into lowercase words plus the username, without duplicates', () => {
    expect(buildSearchTerms('  Asha  Verma ', 'asha')).toEqual(['asha', 'verma']);
  });
});
