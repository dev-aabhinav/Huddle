import { Schema, model } from 'mongoose';

/** One user liking one post. The unique index makes "like" idempotent even under races. */
const likeSchema = new Schema(
  {
    post: { type: Schema.Types.ObjectId, ref: 'Post', required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Also serves "which of these posts did I like?" ({ post: { $in: ids }, user: me }).
likeSchema.index({ post: 1, user: 1 }, { unique: true });
// "All likes by this user" (account deletion).
likeSchema.index({ user: 1 });

export const Like = model('Like', likeSchema);
