import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export const NOTIFICATION_TYPES = [
  'friend_request',
  'friend_accepted',
  'post_liked',
  'post_commented',
  // M6: a call to you ended without being answered (and you didn't decline it).
  'call_missed',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Notifications older than this are deleted by MongoDB (TTL index below). */
export const NOTIFICATION_TTL_SECONDS = 90 * 24 * 60 * 60;

const notificationSchema = new Schema(
  {
    /** Who receives it. */
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    /** Who caused it (sent the request, liked the post...). */
    actor: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    post: { type: Schema.Types.ObjectId, ref: 'Post', default: null },
    read: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// The notification list (newest first, cursor) and the unread count.
notificationSchema.index({ user: 1, createdAt: -1, _id: -1 });
notificationSchema.index({ user: 1, read: 1 });
// Old notifications clean themselves up.
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_TTL_SECONDS });
// One "X liked your post" per person and post, however often they like/unlike/like again.
// Partial: the rule only applies to post_liked (two comments from X are two notifications).
notificationSchema.index(
  { user: 1, actor: 1, post: 1 },
  { unique: true, partialFilterExpression: { type: 'post_liked' } },
);
// For deleting everything someone caused when their account is deleted.
notificationSchema.index({ actor: 1 });

export type NotificationDoc = HydratedDocument<InferSchemaType<typeof notificationSchema>>;
export const Notification = model('Notification', notificationSchema);
