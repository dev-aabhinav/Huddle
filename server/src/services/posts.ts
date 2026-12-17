import mongoose, { type Types } from 'mongoose';
import { AppError, badRequest, forbidden, notFoundError } from '../lib/errors.js';
import { decodeCursor, toPage } from '../lib/cursor.js';
import type { Logger } from '../lib/logger.js';
import { afterTimeCursor, timeCursorOf } from '../lib/timeCursor.js';
import { Comment } from '../models/Comment.js';
import { Like } from '../models/Like.js';
import { Post } from '../models/Post.js';
import {
  SUMMARY_FIELDS,
  User,
  toUserSummary,
  type UserDoc,
  type UserSummary,
} from '../models/User.js';
import { timeCursor } from '../schemas/posts.js';
import type { MediaStore } from './media/index.js';
import type { ImageUrls, PostImageUrls } from './media/urls.js';
import type { NotificationService } from './notifications.js';
import { canSeeDetails, type UserService } from './users.js';

const DUPLICATE_KEY = 11000;

export interface PostView {
  id: string;
  author: UserSummary;
  text: string;
  images: PostImageUrls[];
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  createdAt: string;
}

export interface CommentView {
  id: string;
  author: UserSummary;
  text: string;
  createdAt: string;
}

/** A post as loaded for display: author populated with summary fields only. */
interface LoadedPost {
  _id: Types.ObjectId;
  author: { _id: Types.ObjectId; name: string; username: string; avatarPublicId?: string | null };
  text: string;
  imagePublicIds: string[];
  likeCount: number;
  commentCount: number;
  createdAt: Date;
}

/**
 * Upload several images in parallel. If any upload fails, delete the ones that succeeded, so a
 * failed post never leaves orphaned files in Cloudinary.
 */
export async function uploadAll(
  media: MediaStore,
  files: Buffer[],
  folder: string,
  logger: Logger,
): Promise<string[]> {
  // allSettled (unlike Promise.all) waits for every upload, so we know which ones succeeded.
  const results = await Promise.allSettled(files.map((data) => media.upload(data, { folder })));
  const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value.publicId] : []));
  if (ok.length === files.length) return ok;
  await destroyAll(media, ok, logger);
  throw new AppError(502, 'UPLOAD_FAILED', 'Image upload failed, please try again');
}

/** Best effort: a failed delete only leaks storage, so log it and carry on. */
export async function destroyAll(
  media: MediaStore | null,
  publicIds: string[],
  logger: Logger,
): Promise<void> {
  if (!media) return;
  await Promise.all(
    publicIds.map((publicId) =>
      media.destroy(publicId).catch((err: unknown) => {
        logger.warn({ err, publicId }, 'could not delete image');
      }),
    ),
  );
}

export function createPostService(deps: {
  images: ImageUrls;
  media: MediaStore | null;
  logger: Logger;
  users: UserService;
  notifications: NotificationService;
}) {
  const { images, media, logger, users, notifications } = deps;

  async function loadMe(userId: string): Promise<UserDoc> {
    const me = await User.findById(userId);
    if (!me) throw new AppError(401, 'USER_NOT_FOUND', 'Account no longer exists');
    return me;
  }

  /** Turn loaded posts into API objects, with ONE query for "which of these did I like?". */
  async function toViews(posts: LoadedPost[], viewerId: string): Promise<PostView[]> {
    const liked = await Like.find({ post: { $in: posts.map((p) => p._id) }, user: viewerId })
      .select('post')
      .lean();
    const likedIds = new Set(liked.map((l) => l.post.toString()));
    return posts.map((p) => ({
      id: p._id.toString(),
      author: toUserSummary(p.author, images),
      text: p.text,
      images: p.imagePublicIds.flatMap((id) => {
        const urls = images.postImage(id);
        return urls ? [urls] : [];
      }),
      likeCount: p.likeCount,
      commentCount: p.commentCount,
      likedByMe: likedIds.has(p._id.toString()),
      createdAt: p.createdAt.toISOString(),
    }));
  }

  /** One newest-first page of posts by the given authors. */
  async function page(
    authorIds: Types.ObjectId[],
    viewerId: string,
    limit: number,
    cursor?: string,
  ) {
    const after = cursor ? decodeCursor(cursor, timeCursor) : null;
    const rows = await Post.find({ author: { $in: authorIds }, ...afterTimeCursor(after, 'desc') })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .populate<{ author: LoadedPost['author'] }>('author', SUMMARY_FIELDS)
      .lean<LoadedPost[]>();
    const { items, nextCursor } = toPage(rows, limit, timeCursorOf);
    return { items: await toViews(items, viewerId), nextCursor };
  }

  /**
   * A post the viewer is allowed to see, or 404. Same rule as profile details: the author
   * themself, a public author, or a friend. Hidden posts answer 404 (not 403), so nobody can
   * probe which post ids exist.
   */
  async function loadVisiblePost(viewerId: string, postId: string) {
    const post = await Post.findById(postId);
    const author = post ? await User.findById(post.author) : null;
    if (!post || !author || !canSeeDetails(author, viewerId)) {
      throw notFoundError('POST_NOT_FOUND', 'Post not found');
    }
    return { post, author };
  }

  async function likeState(userId: string, postId: string) {
    const [post, mine] = await Promise.all([
      Post.findById(postId).select('likeCount').lean(),
      Like.exists({ post: postId, user: userId }),
    ]);
    return { likeCount: post?.likeCount ?? 0, likedByMe: mine !== null };
  }

  return {
    async create(userId: string, text: string, files: Buffer[]): Promise<PostView> {
      if (!text && files.length === 0) {
        throw badRequest('POST_EMPTY', 'A post needs text or at least one image');
      }
      if (files.length > 0 && !media) {
        throw new AppError(503, 'MEDIA_NOT_CONFIGURED', 'Image uploads are not configured');
      }
      const me = await loadMe(userId);
      const imagePublicIds =
        media && files.length > 0 ? await uploadAll(media, files, 'huddle/posts', logger) : [];
      try {
        const post = await Post.create({ author: me._id, text, imagePublicIds });
        const [view] = await toViews([{ ...post.toObject(), author: me }], userId);
        return view!;
      } catch (err) {
        // The post was not saved: do not keep its images.
        await destroyAll(media, imagePublicIds, logger);
        throw err;
      }
    },

    /** My feed: my posts and my friends' posts, newest first (fan-out on read, ADR 0026). */
    async feed(userId: string, limit: number, cursor?: string) {
      const me = await loadMe(userId);
      return page([me._id, ...me.friends], userId, limit, cursor);
    },

    /** Posts on someone's profile, if their privacy setting lets the viewer see them. */
    async listByUser(viewerId: string, username: string, limit: number, cursor?: string) {
      const owner = await users.findVisibleUser(username);
      if (!canSeeDetails(owner, viewerId)) {
        throw forbidden('PROFILE_PRIVATE', 'Only friends can see these posts');
      }
      return page([owner._id], viewerId, limit, cursor);
    },

    async get(viewerId: string, postId: string): Promise<PostView> {
      const { post, author } = await loadVisiblePost(viewerId, postId);
      const [view] = await toViews([{ ...post.toObject(), author }], viewerId);
      return view!;
    },

    /** Delete my post with its comments, likes and images. */
    async remove(userId: string, postId: string): Promise<void> {
      // The author check is in the filter: someone else's post is simply "not found".
      const post = await Post.findOneAndDelete({ _id: postId, author: userId });
      if (!post) throw notFoundError('POST_NOT_FOUND', 'Post not found');
      await Promise.all([
        Comment.deleteMany({ post: post._id }),
        Like.deleteMany({ post: post._id }),
      ]);
      await destroyAll(media, post.imagePublicIds, logger);
    },

    /**
     * Like. Idempotent (PUT): the unique (post, user) index decides whether this is a new like,
     * and only a new like increments the counter. Two parallel likes count once.
     */
    async like(userId: string, postId: string) {
      const { post } = await loadVisiblePost(userId, postId);
      try {
        await Like.create({ post: post._id, user: userId });
        await Post.updateOne({ _id: post._id }, { $inc: { likeCount: 1 } });
        // Only for a NEW like (a duplicate throws above and skips this).
        await notifications.notify({
          user: post.author,
          type: 'post_liked',
          actor: userId,
          post: post._id,
        });
      } catch (err) {
        if (!(err instanceof mongoose.mongo.MongoServerError && err.code === DUPLICATE_KEY)) {
          throw err;
        }
      }
      return likeState(userId, postId);
    },

    /** Unlike. Only decrements if a like was actually deleted. */
    async unlike(userId: string, postId: string) {
      const { post } = await loadVisiblePost(userId, postId);
      const { deletedCount } = await Like.deleteOne({ post: post._id, user: userId });
      if (deletedCount === 1) {
        await Post.updateOne({ _id: post._id }, { $inc: { likeCount: -1 } });
      }
      return likeState(userId, postId);
    },

    /** Comments under a post, oldest first (reads like a conversation). */
    async comments(viewerId: string, postId: string, limit: number, cursor?: string) {
      const { post } = await loadVisiblePost(viewerId, postId);
      const after = cursor ? decodeCursor(cursor, timeCursor) : null;
      const rows = await Comment.find({ post: post._id, ...afterTimeCursor(after, 'asc') })
        .sort({ createdAt: 1, _id: 1 })
        .limit(limit + 1)
        .populate<{ author: LoadedPost['author'] }>('author', SUMMARY_FIELDS)
        .lean();
      const { items, nextCursor } = toPage(rows, limit, timeCursorOf);
      return {
        // A comment whose author was deleted a moment ago has no author: skip it.
        items: items.filter((c) => c.author).map((c) => toCommentView(c)),
        nextCursor,
      };
    },

    async addComment(userId: string, postId: string, text: string): Promise<CommentView> {
      const { post } = await loadVisiblePost(userId, postId);
      const me = await loadMe(userId);
      const comment = await Comment.create({ post: post._id, author: me._id, text });
      await Post.updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });
      await notifications.notify({
        user: post.author,
        type: 'post_commented',
        actor: me._id,
        post: post._id,
      });
      return toCommentView({ ...comment.toObject(), author: me });
    },

    /** The comment's author or the post's author may delete it. */
    async removeComment(userId: string, postId: string, commentId: string): Promise<void> {
      const { post } = await loadVisiblePost(userId, postId);
      const comment = await Comment.findOne({ _id: commentId, post: post._id });
      if (!comment) throw notFoundError('COMMENT_NOT_FOUND', 'Comment not found');
      if (!comment.author.equals(userId) && !post.author.equals(userId)) {
        // They can see the comment, so 403 reveals nothing new.
        throw forbidden(
          'NOT_ALLOWED',
          'You can only delete your own comments or comments on your posts',
        );
      }
      const { deletedCount } = await Comment.deleteOne({ _id: comment._id });
      if (deletedCount === 1) {
        await Post.updateOne({ _id: post._id }, { $inc: { commentCount: -1 } });
      }
    },
  };

  function toCommentView(c: {
    _id: Types.ObjectId;
    author: LoadedPost['author'];
    text: string;
    createdAt: Date;
  }): CommentView {
    return {
      id: c._id.toString(),
      author: toUserSummary(c.author, images),
      text: c.text,
      createdAt: c.createdAt.toISOString(),
    };
  }
}

export type PostService = ReturnType<typeof createPostService>;
