import mongoose, { type Types } from 'mongoose';
import { decodeCursor, encodeCursor } from '../lib/cursor.js';
import type { Logger } from '../lib/logger.js';
import { afterTimeCursor, timeCursorOf } from '../lib/timeCursor.js';
import { Notification, type NotificationType } from '../models/Notification.js';
import { SUMMARY_FIELDS, toUserSummary, type UserSummary } from '../models/User.js';
import type { Hub } from '../realtime/hub.js';
import { timeCursor } from '../schemas/posts.js';
import type { ImageUrls } from './media/urls.js';

const DUPLICATE_KEY = 11000;

export interface NotificationView {
  id: string;
  type: NotificationType;
  actor: UserSummary | null;
  postId: string | null;
  read: boolean;
  createdAt: string;
}

type Populated = {
  _id: Types.ObjectId;
  type: NotificationType;
  actor: Parameters<typeof toUserSummary>[0] | null;
  post: Types.ObjectId | null;
  read: boolean;
  createdAt: Date;
};

export function createNotificationService(deps: { images: ImageUrls; hub: Hub; logger: Logger }) {
  const { images, hub, logger } = deps;

  function toView(n: Populated): NotificationView {
    return {
      id: n._id.toString(),
      type: n.type,
      // null if the actor deleted their account in the meantime.
      actor: n.actor ? toUserSummary(n.actor, images) : null,
      postId: n.post?.toString() ?? null,
      read: n.read,
      createdAt: n.createdAt.toISOString(),
    };
  }

  return {
    /**
     * Store a notification and push it to the user's open tabs.
     *
     * BEST EFFORT: a notification is a side effect of the real action (a like, a friend request).
     * If storing it fails, the action must still succeed, so errors are logged, never thrown.
     * Nobody is notified about their own actions (liking your own post).
     */
    async notify(input: {
      user: Types.ObjectId | string;
      type: NotificationType;
      actor: Types.ObjectId | string;
      post?: Types.ObjectId | string;
    }): Promise<void> {
      if (input.user.toString() === input.actor.toString()) return;
      try {
        const created = await Notification.create({ ...input, post: input.post ?? null });
        const n = await Notification.findById(created._id)
          .populate<{ actor: Populated['actor'] }>('actor', SUMMARY_FIELDS)
          .lean<Populated>();
        if (n) hub.toUsers([input.user.toString()], 'notification:new', toView(n));
      } catch (err) {
        // Like → unlike → like again: the unique index keeps one "liked your post" per person
        // and post, so repeated likes don't spam the author. That duplicate is expected.
        if (err instanceof mongoose.mongo.MongoServerError && err.code === DUPLICATE_KEY) return;
        logger.warn({ err, type: input.type }, 'Could not create notification');
      }
    },

    async list(userId: string, limit: number, cursor?: string) {
      const after = cursor ? decodeCursor(cursor, timeCursor) : null;
      const rows = await Notification.find({ user: userId, ...afterTimeCursor(after, 'desc') })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .populate<{ actor: Populated['actor'] }>('actor', SUMMARY_FIELDS)
        .lean<Populated[]>();
      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      const last = items.at(-1);
      return {
        items: items.map(toView),
        nextCursor: hasMore && last ? encodeCursor(timeCursorOf(last)) : null,
      };
    },

    async unreadCount(userId: string): Promise<number> {
      return Notification.countDocuments({ user: userId, read: false });
    },

    async markAllRead(userId: string): Promise<void> {
      await Notification.updateMany({ user: userId, read: false }, { $set: { read: true } });
    },
  };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
