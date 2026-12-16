import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export const MAX_COMMENT_TEXT = 500;

const commentSchema = new Schema(
  {
    post: { type: Schema.Types.ObjectId, ref: 'Post', required: true },
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, trim: true, maxlength: MAX_COMMENT_TEXT },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Comments under a post, oldest first, cursor-paginated (createdAt, then _id as a tiebreak).
commentSchema.index({ post: 1, createdAt: 1, _id: 1 });
// "All comments by this user" (account deletion).
commentSchema.index({ author: 1 });

export type CommentDoc = HydratedDocument<InferSchemaType<typeof commentSchema>>;
export const Comment = model('Comment', commentSchema);
