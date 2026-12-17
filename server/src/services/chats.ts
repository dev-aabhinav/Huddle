import mongoose, { Types } from 'mongoose';
import { decodeCursor, encodeCursor } from '../lib/cursor.js';
import { AppError, badRequest, forbidden, notFoundError } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import { Chat, directKeyOf, type ChatDoc } from '../models/Chat.js';
import { Message } from '../models/Message.js';
import { SUMMARY_FIELDS, User, toUserSummary, type UserSummary } from '../models/User.js';
import type { Hub } from '../realtime/hub.js';
import { timeCursor } from '../schemas/posts.js';
import type { MediaStore } from './media/index.js';
import type { ImageUrls, PostImageUrls } from './media/urls.js';
import { destroyAll, uploadAll } from './posts.js';
import type { UserService } from './users.js';

const DUPLICATE_KEY = 11000;
/** Catch-up after a reconnect returns at most this many messages per request (then pages on). */
const MAX_CATCH_UP = 100;

export interface ChatMemberView {
  user: UserSummary;
  lastDeliveredSeq: number;
  lastReadSeq: number;
}

/**
 * A chat as every member sees it. Deliberately the same for all members (no "my unread count"
 * field), so one object can be pushed to the whole room. Each client computes its own unread
 * count as `lastSeq - (my member).lastReadSeq`.
 */
export interface ChatView {
  id: string;
  type: 'direct' | 'group';
  name: string | null;
  members: ChatMemberView[];
  lastSeq: number;
  lastMessage: {
    seq: number;
    senderId: string;
    text: string;
    hasImage: boolean;
    createdAt: string;
  } | null;
  lastMessageAt: string;
  createdAt: string;
}

export interface MessageView {
  id: string;
  chatId: string;
  seq: number;
  /** null if the sender has deleted their account. */
  sender: UserSummary | null;
  clientMessageId: string;
  text: string;
  image: PostImageUrls | null;
  createdAt: string;
}

type SummarySource = Parameters<typeof toUserSummary>[0];

function isDuplicateKey(err: unknown): boolean {
  return err instanceof mongoose.mongo.MongoServerError && err.code === DUPLICATE_KEY;
}

export function createChatService(deps: {
  images: ImageUrls;
  media: MediaStore | null;
  logger: Logger;
  hub: Hub;
  users: UserService;
}) {
  const { images, media, logger, hub, users } = deps;

  /** The chat, if `userId` is a member. Non-members get the same 404 as a missing chat. */
  async function loadChat(chatId: string, userId: string): Promise<ChatDoc> {
    const chat = await Chat.findOne({ _id: chatId, 'members.user': userId });
    if (!chat) throw notFoundError('CHAT_NOT_FOUND', 'Chat not found');
    return chat;
  }

  /** Views for several chats with ONE query for all their members' names and avatars. */
  async function toViews(chats: ChatDoc[]): Promise<ChatView[]> {
    const ids = [...new Set(chats.flatMap((c) => c.members.map((m) => m.user.toString())))];
    const people = await User.find({ _id: { $in: ids } })
      .select(SUMMARY_FIELDS)
      .lean<SummarySource[]>();
    const byId = new Map(people.map((p) => [p._id.toString(), toUserSummary(p, images)]));
    return chats.map((chat) => ({
      id: chat._id.toString(),
      type: chat.type,
      name: chat.name ?? null,
      members: chat.members.flatMap((m) => {
        const user = byId.get(m.user.toString());
        // A member whose account was deleted is simply left out.
        return user
          ? [{ user, lastDeliveredSeq: m.lastDeliveredSeq, lastReadSeq: m.lastReadSeq }]
          : [];
      }),
      lastSeq: chat.lastSeq,
      lastMessage: chat.lastMessage
        ? {
            seq: chat.lastMessage.seq ?? 0,
            senderId: chat.lastMessage.sender?.toString() ?? '',
            text: chat.lastMessage.text ?? '',
            hasImage: chat.lastMessage.hasImage ?? false,
            createdAt: (chat.lastMessage.createdAt ?? chat.lastMessageAt).toISOString(),
          }
        : null,
      lastMessageAt: chat.lastMessageAt.toISOString(),
      createdAt: chat.createdAt.toISOString(),
    }));
  }

  async function toView(chat: ChatDoc): Promise<ChatView> {
    return (await toViews([chat]))[0]!;
  }

  function toMessageView(m: {
    _id: Types.ObjectId;
    chat: Types.ObjectId;
    seq: number;
    sender: SummarySource | null;
    clientMessageId: string;
    text: string;
    imagePublicId?: string | null;
    createdAt: Date;
  }): MessageView {
    return {
      id: m._id.toString(),
      chatId: m.chat.toString(),
      seq: m.seq,
      sender: m.sender ? toUserSummary(m.sender, images) : null,
      clientMessageId: m.clientMessageId,
      text: m.text,
      image: m.imagePublicId ? images.postImage(m.imagePublicId) : null,
      createdAt: m.createdAt.toISOString(),
    };
  }

  async function messageView(id: Types.ObjectId): Promise<MessageView> {
    const m = await Message.findById(id)
      .populate<{ sender: SummarySource | null }>('sender', SUMMARY_FIELDS)
      .lean();
    if (!m) throw notFoundError('MESSAGE_NOT_FOUND', 'Message not found');
    return toMessageView(m);
  }

  /** Tell every member about a chat they were just added to, and subscribe their sockets. */
  function announce(view: ChatView) {
    const ids = view.members.map((m) => m.user.id);
    hub.joinChat(ids, view.id);
    hub.toUsers(ids, 'chat:new', view);
  }

  async function areFriends(a: string | Types.ObjectId, b: string | Types.ObjectId) {
    return (await User.exists({ _id: a, friends: b })) !== null;
  }

  return {
    /**
     * Open the direct chat with a friend, creating it the first time. Idempotent: pressing
     * "Message" twice, even at the same moment on two devices, gives the same chat (unique
     * directKey; the loser of the race reads the winner's chat).
     */
    async openDirect(
      userId: string,
      username: string,
    ): Promise<{ chat: ChatView; created: boolean }> {
      const target = await users.findVisibleUser(username);
      if (target._id.equals(userId)) {
        throw badRequest('CANNOT_CHAT_SELF', 'You cannot start a chat with yourself');
      }
      const directKey = directKeyOf(userId, target._id.toString());
      const existing = await Chat.findOne({ directKey });
      if (existing) return { chat: await toView(existing), created: false };

      if (!(await areFriends(userId, target._id))) {
        throw forbidden('NOT_FRIENDS', 'You can only message your friends');
      }
      try {
        const chat = await Chat.create({
          type: 'direct',
          directKey,
          createdBy: userId,
          members: [{ user: userId }, { user: target._id }],
        });
        const view = await toView(chat);
        announce(view);
        return { chat: view, created: true };
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
        const chat = await Chat.findOne({ directKey });
        if (!chat) throw err;
        return { chat: await toView(chat), created: false };
      }
    },

    /** Create a group with some of your friends. */
    async createGroup(userId: string, name: string, memberIds: string[]): Promise<ChatView> {
      const others = [...new Set(memberIds)].filter((id) => id !== userId);
      if (others.length === 0) throw badRequest('NO_MEMBERS', 'Add at least one friend');
      const me = await User.findById(userId).select('friends');
      if (!me) throw new AppError(401, 'USER_NOT_FOUND', 'Account no longer exists');
      const friendIds = new Set(me.friends.map((f) => f.toString()));
      if (others.some((id) => !friendIds.has(id))) {
        throw forbidden('NOT_FRIENDS', 'You can only add your friends to a group');
      }
      const chat = await Chat.create({
        type: 'group',
        name,
        createdBy: userId,
        members: [{ user: userId }, ...others.map((id) => ({ user: id }))],
      });
      const view = await toView(chat);
      announce(view);
      return view;
    },

    /** My chats, most recently active first. */
    async list(userId: string, limit: number, cursor?: string) {
      const after = cursor ? decodeCursor(cursor, timeCursor) : null;
      const filter = after
        ? {
            $or: [
              { lastMessageAt: { $lt: new Date(after.t) } },
              { lastMessageAt: new Date(after.t), _id: { $lt: new Types.ObjectId(after.id) } },
            ],
          }
        : {};
      const rows = await Chat.find({ 'members.user': userId, ...filter })
        .sort({ lastMessageAt: -1, _id: -1 })
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      const last = items.at(-1);
      return {
        items: await toViews(items),
        nextCursor:
          hasMore && last
            ? encodeCursor({ t: last.lastMessageAt.toISOString(), id: last._id.toString() })
            : null,
      };
    },

    async get(userId: string, chatId: string): Promise<ChatView> {
      return toView(await loadChat(chatId, userId));
    },

    /**
     * History. `before`: older pages, newest first (scrolling up). `after`: everything since a
     * seq, oldest first (catch-up after a reconnect, ADR 0021). Cursors are plain seq numbers.
     */
    async messages(
      userId: string,
      chatId: string,
      query: { limit: number; before?: number; after?: number },
    ) {
      const chat = await loadChat(chatId, userId);
      const catchUp = query.after !== undefined;
      const limit = catchUp ? Math.min(query.limit, MAX_CATCH_UP) : query.limit;
      const seqFilter = catchUp
        ? { $gt: query.after }
        : query.before !== undefined
          ? { $lt: query.before }
          : undefined;
      const rows = await Message.find({ chat: chat._id, ...(seqFilter ? { seq: seqFilter } : {}) })
        .sort({ seq: catchUp ? 1 : -1 })
        .limit(limit + 1)
        .populate<{ sender: SummarySource | null }>('sender', SUMMARY_FIELDS)
        .lean();
      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      const last = items.at(-1);
      return {
        items: items.map(toMessageView),
        nextCursor: hasMore && last ? String(last.seq) : null,
      };
    },

    /**
     * Send a message (ADR 0021). The order of steps is the whole point:
     *
     * 1. Already stored with this clientMessageId? Return it (a retry). Nothing new happens.
     * 2. Upload the image, if any (before taking a seq, so a failed upload wastes nothing).
     * 3. Take the next seq: one atomic $inc on the chat, which also checks membership.
     * 4. Insert the message. A duplicate-key error here means a retry raced us: return theirs.
     * 5. Update the chat's preview and the sender's own receipts.
     * 6. Only now, with the message safely stored, broadcast it to the chat room.
     *
     * The caller (socket handler or REST route) returns the message to the sender as the ack.
     */
    async send(
      userId: string,
      chatId: string,
      input: { clientMessageId: string; text: string; image?: Buffer },
    ): Promise<{ message: MessageView; duplicate: boolean }> {
      const previous = await Message.findOne({
        sender: userId,
        clientMessageId: input.clientMessageId,
      }).select('_id chat');
      if (previous) {
        if (!previous.chat.equals(chatId)) {
          throw badRequest('CLIENT_ID_REUSED', 'This message id was already used in another chat');
        }
        return { message: await messageView(previous._id), duplicate: true };
      }
      if (!input.text && !input.image) throw badRequest('EMPTY_MESSAGE', 'Message is empty');

      // Membership, then (direct chats) "still friends?". The friend check also returns the
      // sender's name and avatar for the message view, so the new message is never read back
      // from the database (M7: 9 round trips per message down to 6, measured in bench/).
      const chatInfo = await Chat.findOne({ _id: chatId, 'members.user': userId })
        .select('type members.user')
        .lean();
      if (!chatInfo) throw notFoundError('CHAT_NOT_FOUND', 'Chat not found');
      let sender: SummarySource | null;
      if (chatInfo.type === 'direct') {
        const other = chatInfo.members.find((m) => !m.user.equals(userId));
        sender = other
          ? await User.findOne({ _id: userId, friends: other.user })
              .select(SUMMARY_FIELDS)
              .lean<SummarySource>()
          : null;
        if (!sender) throw forbidden('NOT_FRIENDS', 'You can only message your friends');
      } else {
        sender = await User.findById(userId).select(SUMMARY_FIELDS).lean<SummarySource>();
      }

      let imagePublicId: string | null = null;
      if (input.image) {
        if (!media)
          throw new AppError(503, 'MEDIA_NOT_CONFIGURED', 'Image uploads are not configured');
        imagePublicId = (await uploadAll(media, [input.image], 'huddle/chats', logger))[0] ?? null;
      }

      try {
        const now = new Date();
        // The filter repeats the membership check: if the user left the group a millisecond
        // ago, no seq is taken.
        const chat = await Chat.findOneAndUpdate(
          { _id: chatId, 'members.user': userId },
          { $inc: { lastSeq: 1 }, $set: { lastMessageAt: now } },
          { returnDocument: 'after', projection: { lastSeq: 1 } },
        );
        if (!chat) throw notFoundError('CHAT_NOT_FOUND', 'Chat not found');
        const seq = chat.lastSeq;

        let saved;
        try {
          saved = await Message.create({
            chat: chatId,
            seq,
            sender: userId,
            clientMessageId: input.clientMessageId,
            text: input.text,
            imagePublicId,
          });
        } catch (err) {
          if (!isDuplicateKey(err)) throw err;
          // A retry of the same message won the race. This seq stays unused (a gap), which
          // is harmless: catch-up asks for "seq > N", never "exactly N+1".
          const winner = await Message.findOne({
            sender: userId,
            clientMessageId: input.clientMessageId,
          }).select('_id');
          if (!winner) throw err;
          await destroyAll(media, imagePublicId ? [imagePublicId] : [], logger);
          return { message: await messageView(winner._id), duplicate: true };
        }

        // ONE update for two things (an update pipeline: each stage computes from the stored
        // document, so the conditions run inside MongoDB, atomically):
        //  - the chat-list preview, only if no newer message got there first;
        //  - my own message counts as delivered to and read by me ($max: never backwards).
        // $literal stops MongoDB from reading user text such as "$lastSeq" as a field name.
        const preview = {
          seq,
          sender: saved.sender,
          text: input.text.slice(0, 200),
          hasImage: imagePublicId !== null,
          createdAt: saved.createdAt,
        };
        await Chat.updateOne(
          { _id: chatId },
          [
            {
              $set: {
                lastMessage: {
                  $cond: [
                    { $lt: [{ $ifNull: ['$lastMessage.seq', 0] }, seq] },
                    { $literal: preview },
                    '$lastMessage',
                  ],
                },
                members: {
                  $map: {
                    input: '$members',
                    as: 'm',
                    in: {
                      $cond: [
                        { $eq: ['$$m.user', saved.sender] },
                        {
                          $mergeObjects: [
                            '$$m',
                            {
                              lastReadSeq: { $max: ['$$m.lastReadSeq', seq] },
                              lastDeliveredSeq: { $max: ['$$m.lastDeliveredSeq', seq] },
                            },
                          ],
                        },
                        '$$m',
                      ],
                    },
                  },
                },
              },
            },
          ],
          { updatePipeline: true },
        );

        // Built from what we just saved plus the sender loaded above: no read-back.
        const message = toMessageView({ ...saved.toObject(), sender });
        hub.toChat(chatId, 'message:new', message);
        return { message, duplicate: false };
      } catch (err) {
        // Nothing references the uploaded image if we failed: don't leave it in Cloudinary.
        if (imagePublicId) await destroyAll(media, [imagePublicId], logger);
        throw err;
      }
    },

    /**
     * Move my delivered/read position forward to `seq` (never backwards, never past the last
     * message). Broadcasts a receipt only if something changed, so repeated "read 57" events
     * from several tabs cost one database round trip and no broadcast.
     */
    async markReceipt(userId: string, chatId: string, seq: number, kind: 'delivered' | 'read') {
      const field = kind === 'read' ? 'lastReadSeq' : 'lastDeliveredSeq';
      const updated = await Chat.findOneAndUpdate(
        {
          _id: chatId,
          lastSeq: { $gte: seq },
          members: { $elemMatch: { user: userId, [field]: { $lt: seq } } },
        },
        // Read implies delivered.
        kind === 'read'
          ? { $max: { 'members.$.lastReadSeq': seq, 'members.$.lastDeliveredSeq': seq } }
          : { $max: { 'members.$.lastDeliveredSeq': seq } },
        { returnDocument: 'after', projection: { members: 1 } },
      );
      if (!updated) {
        await loadChat(chatId, userId); // 404 if not a member; otherwise nothing to change
        return { changed: false };
      }
      const me = updated.members.find((m) => m.user.equals(userId))!;
      hub.toChat(chatId, 'receipt', {
        chatId,
        userId,
        lastDeliveredSeq: me.lastDeliveredSeq,
        lastReadSeq: me.lastReadSeq,
      });
      return { changed: true };
    },

    /** Leave a group. The last person out deletes it, with its messages and images. */
    async leave(userId: string, chatId: string): Promise<void> {
      const chat = await loadChat(chatId, userId);
      if (chat.type === 'direct') {
        throw badRequest('CANNOT_LEAVE_DIRECT', 'You can only leave group chats');
      }
      const updated = await Chat.findOneAndUpdate(
        { _id: chatId },
        { $pull: { members: { user: new Types.ObjectId(userId) } } },
        { returnDocument: 'after' },
      );
      hub.leaveChat([userId], chatId);
      hub.toUsers([userId], 'chat:removed', { chatId });
      if (updated && updated.members.length === 0) {
        await deleteChats([updated._id], media, logger);
      } else {
        hub.toChat(chatId, 'chat:member_left', { chatId, userId });
      }
    },

    /** Ids of all my chats: a new socket joins each chat's room. */
    async chatIdsOf(userId: string): Promise<string[]> {
      const chats = await Chat.find({ 'members.user': userId }).select('_id').lean();
      return chats.map((c) => c._id.toString());
    },
  };
}

/** Delete chats with all their messages and message images. */
export async function deleteChats(
  chatIds: Types.ObjectId[],
  media: MediaStore | null,
  logger: Logger,
): Promise<void> {
  if (chatIds.length === 0) return;
  const images = await Message.find({ chat: { $in: chatIds }, imagePublicId: { $ne: null } })
    .select('imagePublicId')
    .lean();
  await Message.deleteMany({ chat: { $in: chatIds } });
  await Chat.deleteMany({ _id: { $in: chatIds } });
  await destroyAll(
    media,
    images.flatMap((m) => (m.imagePublicId ? [m.imagePublicId] : [])),
    logger,
  );
}

export type ChatService = ReturnType<typeof createChatService>;
