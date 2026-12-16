import { Types } from 'mongoose';
import type { TimeCursor } from '../schemas/posts.js';

/**
 * MongoDB filter for "items after this cursor" in a (createdAt, _id) ordering.
 * Newest first ('desc'): createdAt earlier than the cursor, or the same createdAt and a smaller _id.
 * Oldest first ('asc'): the mirror image.
 */
export function afterTimeCursor(cursor: TimeCursor | null, direction: 'asc' | 'desc') {
  if (!cursor) return {};
  const op = direction === 'desc' ? '$lt' : '$gt';
  const t = new Date(cursor.t);
  return {
    $or: [
      { createdAt: { [op]: t } },
      { createdAt: t, _id: { [op]: new Types.ObjectId(cursor.id) } },
    ],
  };
}

export function timeCursorOf(doc: { createdAt: Date; _id: Types.ObjectId }): TimeCursor {
  return { t: doc.createdAt.toISOString(), id: doc._id.toString() };
}
