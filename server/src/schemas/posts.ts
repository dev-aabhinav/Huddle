import { z } from 'zod';
import { MAX_COMMENT_TEXT } from '../models/Comment.js';
import { MAX_POST_TEXT } from '../models/Post.js';
import { MAX_STORY_CAPTION } from '../models/Story.js';
import { objectIdField } from './users.js';

/** Text part of a new post (multipart field or JSON). Images arrive separately as files. */
export const createPostSchema = z.object({
  text: z.string().trim().max(MAX_POST_TEXT).default(''),
});

export const createCommentSchema = z.object({
  text: z.string().trim().min(1, 'Comment cannot be empty').max(MAX_COMMENT_TEXT),
});

export const createStorySchema = z.object({
  caption: z.string().trim().max(MAX_STORY_CAPTION).default(''),
});

export const commentParams = z.object({ id: objectIdField, commentId: objectIdField });

/**
 * Cursor for lists sorted by (createdAt, _id). createdAt alone is not unique: two posts can be
 * created in the same millisecond, and a cursor of only the time would skip or repeat one of
 * them. Adding the unique _id makes every position exact.
 */
export const timeCursor = z.object({ t: z.iso.datetime(), id: objectIdField });
export type TimeCursor = z.infer<typeof timeCursor>;
