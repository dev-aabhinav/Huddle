import type { z } from 'zod';
import { badRequest } from './errors.js';

/**
 * Cursor pagination helpers (ADR 0022). A cursor is the sort key of the last item the client has,
 * JSON-encoded then base64url-encoded so it is one opaque, URL-safe string. "Opaque" means clients
 * must not build or edit cursors; they just send back what we gave them, so we can change the
 * format later without breaking anyone.
 */
export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** Decode and VALIDATE a cursor: it comes from the client, so it is untrusted input. */
export function decodeCursor<T>(cursor: string, schema: z.ZodType<T>): T {
  try {
    return schema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw badRequest('INVALID_CURSOR', 'Invalid pagination cursor');
  }
}

/**
 * Turn "limit + 1" fetched rows into a page. Fetching one extra row tells us whether another
 * page exists without a separate count query.
 */
export function toPage<T>(
  rows: T[],
  limit: number,
  cursorOf: (last: T) => unknown,
): { items: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  return { items, nextCursor: hasMore && last !== undefined ? encodeCursor(cursorOf(last)) : null };
}
