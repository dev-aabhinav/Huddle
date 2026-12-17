import type { Types } from 'mongoose';
import type { Logger } from '../lib/logger.js';
import { Chat } from '../models/Chat.js';
import { Comment } from '../models/Comment.js';
import { Like } from '../models/Like.js';
import { Message } from '../models/Message.js';
import { Notification } from '../models/Notification.js';
import { Post } from '../models/Post.js';
import { Story } from '../models/Story.js';
import type { MediaStore } from './media/index.js';
import { deleteCallsOf } from './calls.js';
import { deleteChats } from './chats.js';
import { destroyAll } from './posts.js';

/**
 * Remove everything a user created, when their account is deleted:
 * 1. their posts, with all comments and likes on them;
 * 2. their likes and comments on other people's posts, fixing those posts' counters;
 * 3. their stories;
 * 4. all those images in Cloudinary (best effort);
 * 5. (M5) their direct chats entirely, their messages in groups, their group memberships, and
 *    notifications they received or caused;
 * 6. (M6) their call history.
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

  // 5a. Direct chats: a conversation with a deleted account is removed for both people.
  const direct = await Chat.find({ type: 'direct', 'members.user': userId }).select('_id').lean();
  await deleteChats(
    direct.map((c) => c._id),
    media,
    logger,
  );
  // 5b. Groups: their messages go, then they leave. Groups left empty are deleted.
  const ownMessages = await Message.find({ sender: userId, imagePublicId: { $ne: null } })
    .select('imagePublicId')
    .lean();
  await Message.deleteMany({ sender: userId });
  await destroyAll(
    media,
    ownMessages.flatMap((m) => (m.imagePublicId ? [m.imagePublicId] : [])),
    logger,
  );
  await Chat.updateMany({ 'members.user': userId }, { $pull: { members: { user: userId } } });
  // A group's chat-list preview is a copy of its newest message. If that was theirs, clear it,
  // or the deleted user's words would stay visible there.
  await Chat.updateMany({ 'lastMessage.sender': userId }, { $set: { lastMessage: null } });
  const empty = await Chat.find({ type: 'group', members: { $size: 0 } })
    .select('_id')
    .lean();
  await deleteChats(
    empty.map((c) => c._id),
    media,
    logger,
  );
  // 5c. Notifications.
  await Notification.deleteMany({ $or: [{ user: userId }, { actor: userId }] });
  // 6. (M6) Call history, on both sides (like a direct chat with a deleted account).
  await deleteCallsOf(userId);
}
