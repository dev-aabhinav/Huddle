import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export const STORY_LIFETIME_MS = 24 * 60 * 60 * 1000;
/**
 * The TTL index deletes a story this long AFTER it expires. It is a safety net: normally the
 * sweeper (services/stories.ts) deletes expired stories first, together with their Cloudinary
 * image. If MongoDB deleted them at the exact expiry time, nobody would know which images to
 * delete, and they would stay in Cloudinary forever (ADR 0027).
 */
export const STORY_TTL_GRACE_SECONDS = 6 * 60 * 60;
export const MAX_STORY_CAPTION = 200;

const storySchema = new Schema(
  {
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    imagePublicId: { type: String, required: true },
    caption: { type: String, trim: true, maxlength: MAX_STORY_CAPTION, default: '' },
    // Who has seen it. An array is fine here, unlike post likes: a story lives 24 hours and only
    // friends can see it, so it can never hold more than MAX_FRIENDS ids.
    viewers: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

storySchema.index({ expiresAt: 1 }, { expireAfterSeconds: STORY_TTL_GRACE_SECONDS });
// Active stories of me and my friends: { author: { $in: [...] }, expiresAt: { $gt: now } }.
storySchema.index({ author: 1, expiresAt: 1 });

export type StoryDoc = HydratedDocument<InferSchemaType<typeof storySchema>>;
export const Story = model('Story', storySchema);
