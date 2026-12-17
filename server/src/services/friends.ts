import mongoose, { type Types } from 'mongoose';
import { z } from 'zod';
import { AppError, badRequest, conflict, notFoundError } from '../lib/errors.js';
import { decodeCursor, toPage } from '../lib/cursor.js';
import { FriendRequest } from '../models/FriendRequest.js';
import { MAX_FRIENDS, SUMMARY_FIELDS, User, toUserSummary, type UserDoc } from '../models/User.js';
import type { Hub } from '../realtime/hub.js';
import type { ImageUrls } from './media/urls.js';
import type { NotificationService } from './notifications.js';
import { canSeeDetails, type UserService } from './users.js';

const DUPLICATE_KEY = 11000;
/** Incoming/outgoing request lists are short by nature; cap them instead of paginating. */
const MAX_LISTED_REQUESTS = 100;

/**
 * Make two users friends: add each id to the other's `friends` array, and delete any pending
 * requests between them (in either direction).
 *
 * $addToSet adds only if missing, so calling this twice is harmless (idempotent).
 * bulkWrite sends both updates in one round trip. It is NOT a transaction: if the process died
 * between the two updates the friendship would be one-sided. We accept that (ADR 0025): the
 * window is tiny, a one-sided friendship is harmless (we always check the viewer's own list),
 * and accepting again or unfriending repairs it.
 */
async function makeFriends(a: Types.ObjectId, b: Types.ObjectId): Promise<void> {
  await User.bulkWrite([
    { updateOne: { filter: { _id: a }, update: { $addToSet: { friends: b } } } },
    { updateOne: { filter: { _id: b }, update: { $addToSet: { friends: a } } } },
  ]);
  await FriendRequest.deleteMany({
    $or: [
      { from: a, to: b },
      { from: b, to: a },
    ],
  });
}

function assertBelowFriendLimit(...users: UserDoc[]): void {
  if (users.some((u) => u.friends.length >= MAX_FRIENDS)) {
    throw conflict('FRIEND_LIMIT', `Users can have at most ${MAX_FRIENDS} friends`);
  }
}

export function createFriendService(deps: {
  images: ImageUrls;
  users: UserService;
  hub: Hub;
  notifications: NotificationService;
}) {
  const { images, users, hub, notifications } = deps;

  /**
   * Both people's friend lists or request lists just changed: tell their open tabs to refetch
   * (replaces the 60-second polling the web app used in M4).
   */
  function friendsChanged(...userIds: (string | Types.ObjectId)[]) {
    hub.toUsers(
      userIds.map((id) => id.toString()),
      'friends:changed',
    );
  }

  async function loadMe(userId: string): Promise<UserDoc> {
    const me = await User.findById(userId);
    if (!me) throw new AppError(401, 'USER_NOT_FOUND', 'Account no longer exists');
    return me;
  }

  /** One page of a user's friends, sorted by username. */
  async function friendsPage(owner: UserDoc, limit: number, cursor?: string) {
    const after = cursor ? decodeCursor(cursor, z.object({ u: z.string() })) : null;
    const rows = await User.find({
      _id: { $in: owner.friends },
      ...(after ? { username: { $gt: after.u } } : {}),
    })
      .sort({ username: 1 })
      .limit(limit + 1)
      .select(SUMMARY_FIELDS)
      .lean();
    const page = toPage(rows, limit, (last) => ({ u: last.username }));
    return { items: page.items.map((u) => toUserSummary(u, images)), nextCursor: page.nextCursor };
  }

  return {
    async listMine(userId: string, limit: number, cursor?: string) {
      return friendsPage(await loadMe(userId), limit, cursor);
    },

    /** Someone else's friend list: only if their privacy setting allows the viewer to see it. */
    async listOf(viewerId: string, username: string, limit: number, cursor?: string) {
      const owner = await users.findVisibleUser(username);
      if (!canSeeDetails(owner, viewerId)) {
        throw new AppError(403, 'PROFILE_PRIVATE', 'Only friends can see this friend list');
      }
      return friendsPage(owner, limit, cursor);
    },

    async incoming(userId: string) {
      const requests = await FriendRequest.find({ to: userId })
        .sort({ createdAt: -1 })
        .limit(MAX_LISTED_REQUESTS)
        // populate: replace the `from` id with the user's document (a second query, done by Mongoose).
        .populate<{ from: UserDoc }>('from', SUMMARY_FIELDS);
      return requests
        .filter((r) => r.from) // the sender may have just deleted their account
        .map((r) => ({
          id: r._id.toString(),
          user: toUserSummary(r.from, images),
          createdAt: r.createdAt.toISOString(),
        }));
    },

    async outgoing(userId: string) {
      const requests = await FriendRequest.find({ from: userId })
        .sort({ createdAt: -1 })
        .limit(MAX_LISTED_REQUESTS)
        .populate<{ to: UserDoc }>('to', SUMMARY_FIELDS);
      return requests
        .filter((r) => r.to)
        .map((r) => ({
          id: r._id.toString(),
          user: toUserSummary(r.to, images),
          createdAt: r.createdAt.toISOString(),
        }));
    },

    /**
     * Send a request. If the other person already asked us, this accepts theirs instead
     * (both clearly want it), returning { status: 'friends' }.
     */
    async send(userId: string, username: string) {
      const [me, target] = await Promise.all([loadMe(userId), users.findVisibleUser(username)]);
      if (me._id.equals(target._id)) {
        throw badRequest('CANNOT_FRIEND_SELF', 'You cannot send a friend request to yourself');
      }
      if (me.friends.some((id) => id.equals(target._id))) {
        throw conflict('ALREADY_FRIENDS', 'You are already friends');
      }
      assertBelowFriendLimit(me, target);

      const reverse = await FriendRequest.findOne({ from: target._id, to: me._id });
      if (reverse) {
        await makeFriends(me._id, target._id);
        friendsChanged(me._id, target._id);
        // They asked first, so for them this is "your request was accepted".
        await notifications.notify({ user: target._id, type: 'friend_accepted', actor: me._id });
        return { status: 'friends' as const, user: toUserSummary(target, images) };
      }

      try {
        const request = await FriendRequest.create({ from: me._id, to: target._id });
        friendsChanged(me._id, target._id);
        await notifications.notify({ user: target._id, type: 'friend_request', actor: me._id });
        return {
          status: 'pending' as const,
          request: {
            id: request._id.toString(),
            user: toUserSummary(target, images),
            createdAt: request.createdAt.toISOString(),
          },
        };
      } catch (err) {
        // The unique (from, to) index: a request already exists, even if two arrived at once.
        if (err instanceof mongoose.mongo.MongoServerError && err.code === DUPLICATE_KEY) {
          throw conflict('REQUEST_EXISTS', 'Friend request already sent');
        }
        throw err;
      }
    },

    /** Accept a request addressed to me. */
    async accept(userId: string, requestId: string) {
      const request = await FriendRequest.findOne({ _id: requestId, to: userId });
      if (!request) throw notFoundError('REQUEST_NOT_FOUND', 'Friend request not found');
      const [me, sender] = await Promise.all([loadMe(userId), User.findById(request.from)]);
      if (!sender) {
        await request.deleteOne();
        throw notFoundError('USER_NOT_FOUND', 'That account no longer exists');
      }
      assertBelowFriendLimit(me, sender);
      await makeFriends(me._id, sender._id);
      friendsChanged(me._id, sender._id);
      await notifications.notify({ user: sender._id, type: 'friend_accepted', actor: me._id });
      return { user: toUserSummary(sender, images) };
    },

    /**
     * Reject (addressed to me) or cancel (sent by me). The filter includes `to`/`from`, so nobody
     * can touch a request that is not theirs; for them it simply looks like it does not exist.
     */
    async reject(userId: string, requestId: string): Promise<void> {
      const deleted = await FriendRequest.findOneAndDelete({ _id: requestId, to: userId });
      if (!deleted) throw notFoundError('REQUEST_NOT_FOUND', 'Friend request not found');
      friendsChanged(deleted.from, deleted.to);
    },

    async cancel(userId: string, requestId: string): Promise<void> {
      const deleted = await FriendRequest.findOneAndDelete({ _id: requestId, from: userId });
      if (!deleted) throw notFoundError('REQUEST_NOT_FOUND', 'Friend request not found');
      friendsChanged(deleted.from, deleted.to);
    },

    /** Unfriend: remove each from the other's list. Idempotent: unfriending a non-friend is a no-op. */
    async unfriend(userId: string, otherId: string): Promise<void> {
      await User.bulkWrite([
        { updateOne: { filter: { _id: userId }, update: { $pull: { friends: otherId } } } },
        { updateOne: { filter: { _id: otherId }, update: { $pull: { friends: userId } } } },
      ]);
      friendsChanged(userId, otherId);
    },

    /**
     * "People you may know": friends of my friends, ranked by how many friends we share.
     * If that gives fewer than `limit`, fill up with the newest users.
     */
    async suggestions(userId: string, limit = 10) {
      const me = await loadMe(userId);
      const pending = await FriendRequest.find({ $or: [{ from: me._id }, { to: me._id }] }).lean();
      // Everyone who must NOT be suggested: me, my friends, anyone with a pending request.
      const excluded = [
        me._id,
        ...me.friends,
        ...pending.map((r) => (r.from.equals(me._id) ? r.to : r.from)),
      ];

      // An aggregation pipeline: documents flow through the stages in order, like an
      // assembly line. All of it runs inside MongoDB; only the final ranked list comes back.
      const ranked = await User.aggregate<{ _id: Types.ObjectId; mutualCount: number }>([
        // 1. Start from my friends' documents.
        { $match: { _id: { $in: me.friends } } },
        // 2. One document per (my friend, their friend) pair.
        { $unwind: '$friends' },
        // 3. Drop me, my friends and pending people.
        { $match: { friends: { $nin: excluded } } },
        // 4. Count how many of my friends know each candidate = mutual friends.
        { $group: { _id: '$friends', mutualCount: { $sum: 1 } } },
        // 5. Most mutual friends first; _id breaks ties so the order is stable.
        { $sort: { mutualCount: -1, _id: 1 } },
        { $limit: limit },
      ]);

      const rankedUsers = await User.find({
        _id: { $in: ranked.map((r) => r._id) },
        emailVerified: true,
      })
        .select(SUMMARY_FIELDS)
        .lean();
      const byId = new Map(rankedUsers.map((u) => [u._id.toString(), u]));
      const results = ranked.flatMap((r) => {
        const user = byId.get(r._id.toString());
        return user ? [{ user: toUserSummary(user, images), mutualCount: r.mutualCount }] : [];
      });

      if (results.length < limit) {
        const fill = await User.find({
          _id: { $nin: [...excluded, ...ranked.map((r) => r._id)] },
          emailVerified: true,
        })
          .sort({ createdAt: -1 })
          .limit(limit - results.length)
          .select(SUMMARY_FIELDS)
          .lean();
        results.push(...fill.map((u) => ({ user: toUserSummary(u, images), mutualCount: 0 })));
      }
      return results;
    },
  };
}

export type FriendService = ReturnType<typeof createFriendService>;
