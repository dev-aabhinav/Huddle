import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export const MAX_POST_TEXT = 2000;
export const MAX_POST_IMAGES = 4;

/**
 * A post. Likes and comments live in their own collections (ADR 0026): a popular post could get
 * any number of them, and an unbounded array inside one document would eventually hit the 16 MB
 * limit and make every read of the post slower. The post keeps COUNTERS (likeCount,
 * commentCount) so the feed can show totals without counting on every read.
 */
const postSchema = new Schema(
  {
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, trim: true, maxlength: MAX_POST_TEXT, default: '' },
    // Cloudinary public ids; URLs are built per use (ADR 0013).
    imagePublicIds: { type: [String], default: [] },
    likeCount: { type: Number, default: 0, min: 0 },
    commentCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// The feed query is { author: { $in: [me, ...friends] } } sorted newest first. With this index
// MongoDB reads each author's posts already in order and merges them (SORT_MERGE), instead of
// loading every matching post and sorting in memory. _id breaks ties between equal createdAt.
postSchema.index({ author: 1, createdAt: -1, _id: -1 });

export type PostDoc = HydratedDocument<InferSchemaType<typeof postSchema>>;
export const Post = model('Post', postSchema);
