import { AppError, conflict, notFoundError } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import { STORY_LIFETIME_MS, Story } from '../models/Story.js';
import {
  SUMMARY_FIELDS,
  User,
  toUserSummary,
  type UserDoc,
  type UserSummary,
} from '../models/User.js';
import type { MediaStore } from './media/index.js';
import type { ImageUrls } from './media/urls.js';
import type { Types } from 'mongoose';

/** At most this many live stories per user: each one is a stored image (cost control). */
export const MAX_ACTIVE_STORIES = 20;
const SWEEP_BATCH = 100;

export interface StoryView {
  id: string;
  image: string | null;
  caption: string;
  createdAt: string;
  expiresAt: string;
  seen: boolean;
  viewCount?: number;
}

export interface StoryGroup {
  user: UserSummary;
  stories: StoryView[];
  allSeen: boolean;
}

type Author = {
  _id: Types.ObjectId;
  name: string;
  username: string;
  avatarPublicId?: string | null;
};

export function createStoryService(deps: {
  images: ImageUrls;
  media: MediaStore | null;
  logger: Logger;
}) {
  const { images, media, logger } = deps;

  async function loadMe(userId: string): Promise<UserDoc> {
    const me = await User.findById(userId);
    if (!me) throw new AppError(401, 'USER_NOT_FOUND', 'Account no longer exists');
    return me;
  }

  /** Stories are for friends only, whatever the profile's privacy setting. */
  function canSeeStoriesOf(me: UserDoc, authorId: Types.ObjectId): boolean {
    return me._id.equals(authorId) || me.friends.some((id) => id.equals(authorId));
  }

  /** A live story the viewer may see, or 404. */
  async function loadVisibleStory(me: UserDoc, storyId: string) {
    const story = await Story.findOne({ _id: storyId, expiresAt: { $gt: new Date() } });
    if (!story || !canSeeStoriesOf(me, story.author)) {
      throw notFoundError('STORY_NOT_FOUND', 'Story not found');
    }
    return story;
  }

  return {
    async create(userId: string, data: Buffer, caption: string): Promise<StoryView> {
      if (!media)
        throw new AppError(503, 'MEDIA_NOT_CONFIGURED', 'Image uploads are not configured');
      const me = await loadMe(userId);
      const active = await Story.countDocuments({ author: me._id, expiresAt: { $gt: new Date() } });
      if (active >= MAX_ACTIVE_STORIES) {
        throw conflict('STORY_LIMIT', `At most ${MAX_ACTIVE_STORIES} stories at a time`);
      }
      const uploaded = await media.upload(data, { folder: 'huddle/stories' });
      const story = await Story.create({
        author: me._id,
        imagePublicId: uploaded.publicId,
        caption,
        expiresAt: new Date(Date.now() + STORY_LIFETIME_MS),
      });
      return toView(story, me._id, true);
    },

    /**
     * The "story tray": live stories of me and my friends, grouped by person. My own group
     * first, then people with unseen stories, then the rest; within each, most recent first.
     */
    async tray(userId: string): Promise<StoryGroup[]> {
      const me = await loadMe(userId);
      const stories = await Story.find({
        author: { $in: [me._id, ...me.friends] },
        expiresAt: { $gt: new Date() },
      })
        .sort({ createdAt: 1 })
        .populate<{ author: Author }>('author', SUMMARY_FIELDS)
        .lean();

      const groups = new Map<string, { user: UserSummary; stories: StoryView[]; latest: number }>();
      for (const story of stories) {
        if (!story.author) continue; // author deleted a moment ago
        const key = story.author._id.toString();
        const group = groups.get(key) ?? {
          user: toUserSummary(story.author, images),
          stories: [],
          latest: 0,
        };
        const isMine = story.author._id.equals(me._id);
        group.stories.push(toView({ ...story, author: story.author._id }, me._id, isMine));
        group.latest = Math.max(group.latest, story.createdAt.getTime());
        groups.set(key, group);
      }

      const myId = me._id.toString();
      return [...groups.entries()]
        .map(([key, g]) => ({ key, ...g, allSeen: g.stories.every((s) => s.seen) }))
        .sort(
          (a, b) =>
            Number(b.key === myId) - Number(a.key === myId) ||
            Number(a.allSeen) - Number(b.allSeen) ||
            b.latest - a.latest,
        )
        .map(({ user, stories: list, allSeen }) => ({ user, stories: list, allSeen }));
    },

    /** Mark a friend's story as seen. Idempotent ($addToSet). Viewing my own story records nothing. */
    async markSeen(userId: string, storyId: string): Promise<void> {
      const me = await loadMe(userId);
      const story = await loadVisibleStory(me, storyId);
      if (!story.author.equals(me._id)) {
        await Story.updateOne({ _id: story._id }, { $addToSet: { viewers: me._id } });
      }
    },

    /** Who has seen my story. Only the author may ask (others get 404). */
    async viewers(userId: string, storyId: string): Promise<UserSummary[]> {
      const story = await Story.findOne({
        _id: storyId,
        author: userId,
        expiresAt: { $gt: new Date() },
      })
        .populate<{ viewers: Author[] }>('viewers', SUMMARY_FIELDS)
        .lean();
      if (!story) throw notFoundError('STORY_NOT_FOUND', 'Story not found');
      return story.viewers.filter(Boolean).map((v) => toUserSummary(v, images));
    },

    async remove(userId: string, storyId: string): Promise<void> {
      const story = await Story.findOneAndDelete({ _id: storyId, author: userId });
      if (!story) throw notFoundError('STORY_NOT_FOUND', 'Story not found');
      if (media) {
        await media.destroy(story.imagePublicId).catch((err: unknown) => {
          logger.warn({ err, publicId: story.imagePublicId }, 'could not delete story image');
        });
      }
    },
  };

  function toView(
    story: {
      _id: Types.ObjectId;
      author: Types.ObjectId;
      imagePublicId: string;
      caption: string;
      viewers: Types.ObjectId[];
      createdAt: Date;
      expiresAt: Date;
    },
    viewerId: Types.ObjectId,
    isMine: boolean,
  ): StoryView {
    return {
      id: story._id.toString(),
      image: images.url(story.imagePublicId, 'story'),
      caption: story.caption,
      createdAt: story.createdAt.toISOString(),
      expiresAt: story.expiresAt.toISOString(),
      // My own stories count as seen; the view count is only shown to the author.
      seen: isMine || story.viewers.some((id) => id.equals(viewerId)),
      ...(isMine ? { viewCount: story.viewers.length } : {}),
    };
  }
}

export type StoryService = ReturnType<typeof createStoryService>;

/**
 * Delete expired stories and their images (ADR 0027). Each story is CLAIMED with
 * findOneAndDelete before its image is deleted, so when two server instances sweep at the same
 * time, each story is handled by exactly one of them. Returns how many were removed.
 */
export async function sweepExpiredStories(
  media: MediaStore | null,
  logger: Logger,
  now = new Date(),
): Promise<number> {
  let removed = 0;
  for (;;) {
    const expired = await Story.find({ expiresAt: { $lte: now } })
      .select('_id')
      .limit(SWEEP_BATCH)
      .lean();
    for (const { _id } of expired) {
      const story = await Story.findOneAndDelete({ _id, expiresAt: { $lte: now } });
      if (!story) continue; // another instance got it first
      removed += 1;
      if (media) {
        await media.destroy(story.imagePublicId).catch((err: unknown) => {
          logger.warn({ err, publicId: story.imagePublicId }, 'could not delete story image');
        });
      }
    }
    if (expired.length < SWEEP_BATCH) return removed;
  }
}

/** Run the sweeper every `intervalMs`. Returns a function that stops it (used on shutdown). */
export function startStorySweeper(
  media: MediaStore | null,
  logger: Logger,
  intervalMs = 10 * 60 * 1000,
): () => void {
  const timer = setInterval(() => {
    sweepExpiredStories(media, logger)
      .then((n) => {
        if (n > 0) logger.info({ removed: n }, 'expired stories removed');
      })
      .catch((err: unknown) => logger.error({ err }, 'story sweep failed'));
  }, intervalMs);
  // unref: this timer alone must not keep the process alive (e.g. during shutdown).
  timer.unref();
  return () => clearInterval(timer);
}
