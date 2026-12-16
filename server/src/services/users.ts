import mongoose from 'mongoose';
import { AppError, conflict, notFoundError } from '../lib/errors.js';
import { decodeCursor, toPage } from '../lib/cursor.js';
import { escapeRegex } from '../lib/regex.js';
import type { Logger } from '../lib/logger.js';
import { FriendRequest } from '../models/FriendRequest.js';
import {
  SUMMARY_FIELDS,
  User,
  toPublicUser,
  toUserSummary,
  type PublicUser,
  type UserDoc,
  type UserSummary,
} from '../models/User.js';
import type { UpdateProfileInput } from '../schemas/users.js';
import type { MediaStore } from './media/index.js';
import type { ImageUrls } from './media/urls.js';
import { z } from 'zod';

export type Relationship = 'self' | 'friends' | 'request_sent' | 'request_received' | 'none';

export interface Profile extends UserSummary {
  createdAt: string;
  /** False when privacy is 'friends' and the viewer is not a friend: bio and friends are hidden. */
  detailsVisible: boolean;
  bio?: string;
  friendCount?: number;
}

const DUPLICATE_KEY = 11000;

/** Can `viewerId` see the details (bio, friend list) of `owner`? */
export function canSeeDetails(owner: UserDoc, viewerId: string): boolean {
  return (
    owner._id.equals(viewerId) ||
    owner.privacy === 'public' ||
    owner.friends.some((id) => id.equals(viewerId))
  );
}

export function createUserService(deps: {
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

  /** Find a verified user by username (unverified accounts are invisible to everyone). */
  async function findVisibleUser(username: string): Promise<UserDoc> {
    const user = await User.findOne({ username, emailVerified: true });
    if (!user) throw notFoundError('USER_NOT_FOUND', 'No user with that username');
    return user;
  }

  /** The viewer's relationship to another user, plus the pending request id if there is one. */
  async function relationship(
    me: UserDoc,
    other: UserDoc,
  ): Promise<{ relationship: Relationship; requestId: string | null }> {
    if (me._id.equals(other._id)) return { relationship: 'self', requestId: null };
    if (me.friends.some((id) => id.equals(other._id))) {
      return { relationship: 'friends', requestId: null };
    }
    const pending = await FriendRequest.findOne({
      $or: [
        { from: me._id, to: other._id },
        { from: other._id, to: me._id },
      ],
    });
    if (!pending) return { relationship: 'none', requestId: null };
    return {
      relationship: pending.from.equals(me._id) ? 'request_sent' : 'request_received',
      requestId: pending._id.toString(),
    };
  }

  return {
    findVisibleUser,

    async getProfile(viewerId: string, username: string) {
      const [me, user] = await Promise.all([loadMe(viewerId), findVisibleUser(username)]);
      const visible = canSeeDetails(user, viewerId);
      const profile: Profile = {
        ...toUserSummary(user, images),
        createdAt: user.createdAt.toISOString(),
        detailsVisible: visible,
        // Spread of an empty object adds nothing: hidden fields are left out entirely,
        // rather than sent as null, so there is nothing to leak.
        ...(visible ? { bio: user.bio, friendCount: user.friends.length } : {}),
      };
      return { user: profile, ...(await relationship(me, user)) };
    },

    async updateMe(userId: string, input: UpdateProfileInput): Promise<PublicUser> {
      const me = await loadMe(userId);
      me.set(input);
      try {
        await me.save();
      } catch (err) {
        if (err instanceof mongoose.mongo.MongoServerError && err.code === DUPLICATE_KEY) {
          throw conflict('USERNAME_TAKEN', 'This username is taken');
        }
        throw err;
      }
      return toPublicUser(me, images);
    },

    /**
     * Prefix search over name words and username, sorted by username, cursor-paginated.
     * An anchored regex (^...) on an indexed field can use the index as a range scan.
     */
    async search(viewerId: string, q: string, limit: number, cursor?: string) {
      const after = cursor ? decodeCursor(cursor, z.object({ u: z.string() })) : null;
      const rows = await User.find({
        searchTerms: { $regex: `^${escapeRegex(q)}` },
        emailVerified: true,
        _id: { $ne: viewerId },
        ...(after ? { username: { $gt: after.u } } : {}),
      })
        .sort({ username: 1 })
        .limit(limit + 1)
        .select(SUMMARY_FIELDS)
        .lean();
      const page = toPage(rows, limit, (last) => ({ u: last.username }));
      return {
        items: page.items.map((u) => toUserSummary(u, images)),
        nextCursor: page.nextCursor,
      };
    },

    /** Upload a new avatar, then point the profile at it, then delete the old one. */
    async setAvatar(userId: string, data: Buffer): Promise<PublicUser> {
      if (!media)
        throw new AppError(503, 'MEDIA_NOT_CONFIGURED', 'Image uploads are not configured');
      const me = await loadMe(userId);
      const uploaded = await media.upload(data, { folder: 'huddle/avatars' });
      const oldPublicId = me.avatarPublicId;
      me.avatarPublicId = uploaded.publicId;
      await me.save();
      // Order matters: the profile never points at a deleted image. If deleting the old one
      // fails we only leak storage, not break the profile.
      if (oldPublicId) {
        await media.destroy(oldPublicId).catch((err: unknown) => {
          logger.warn({ err, publicId: oldPublicId }, 'could not delete old avatar');
        });
      }
      return toPublicUser(me, images);
    },

    async removeAvatar(userId: string): Promise<PublicUser> {
      const me = await loadMe(userId);
      const oldPublicId = me.avatarPublicId;
      if (oldPublicId) {
        me.avatarPublicId = null;
        await me.save();
        if (media) {
          await media.destroy(oldPublicId).catch((err: unknown) => {
            logger.warn({ err, publicId: oldPublicId }, 'could not delete avatar');
          });
        }
      }
      return toPublicUser(me, images);
    },
  };
}

export type UserService = ReturnType<typeof createUserService>;
