import type { Types } from 'mongoose';
import type { Logger } from '../lib/logger.js';
import { Comment } from '../models/Comment.js';
import { Like } from '../models/Like.js';
import { Post } from '../models/Post.js';
import { Story } from '../models/Story.js';
import type { MediaStore } from './media/index.js';
import { destroyAll } from './posts.js';

/**
 * Remove everything a user created, when their account is deleted:
 * 1. their posts, with all comments and likes on them;
 * 2. their likes and comments on other people's posts, fixing those posts' counters;
 * 3. their stories;
 * 4. all those images in Cloudinary (best effort).
 * Each step is safe to run again, so a failed deletion can simply be retried.
 */
export async function deleteUserContent(
  userId: Types.ObjectId,
  media: MediaStore | null,
  logger: Logger,
): Promise<void> {
  // 1. Own posts.
  const posts = await Post.find({ author: userId }).select('imagePublicIds').lean();
  const postIds = posts.map((p) => p._id);
  await Comment.deleteMany({ post: { $in: postIds } });
  await Like.deleteMany({ post: { $in: postIds } });
  await Post.deleteMany({ _id: { $in: postIds } });

  // 2a. Likes on others' posts: one like per post, so each liked post loses exactly 1.
  const likes = await Like.find({ user: userId }).select('post').lean();
  await Like.deleteMany({ user: userId });
  if (likes.length > 0) {
    await Post.updateMany({ _id: { $in: likes.map((l) => l.post) } }, { $inc: { likeCount: -1 } });
  }

  // 2b. Comments on others' posts: count per post with an aggregation, then decrement each.
  const perPost = await Comment.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { author: userId } },
    { $group: { _id: '$post', n: { $sum: 1 } } },
  ]);
  await Comment.deleteMany({ author: userId });
  if (perPost.length > 0) {
    await Post.bulkWrite(
      perPost.map(({ _id, n }) => ({
        updateOne: { filter: { _id }, update: { $inc: { commentCount: -n } } },
      })),
    );
  }

  // 3. Stories.
  const stories = await Story.find({ author: userId }).select('imagePublicId').lean();
  await Story.deleteMany({ author: userId });

  // 4. Images.
  await destroyAll(
    media,
    [...posts.flatMap((p) => p.imagePublicIds), ...stories.map((s) => s.imagePublicId)],
    logger,
  );
}
