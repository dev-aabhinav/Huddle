import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

/** A group holds at most this many people (including its creator). */
export const MAX_GROUP_MEMBERS = 50;
export const MAX_GROUP_NAME = 60;

/**
 * One member of a chat, with their receipt "high-water marks" (ADR 0021): instead of a
 * read/delivered flag on every message, each member has the highest seq they have received and
 * read. "Read up to 57" is one number, however many messages that covers.
 */
const memberSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    lastDeliveredSeq: { type: Number, default: 0 },
    lastReadSeq: { type: Number, default: 0 },
    joinedAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
);

const chatSchema = new Schema(
  {
    type: { type: String, enum: ['direct', 'group'], required: true },
    // Groups only. A direct chat is shown with the other person's name.
    name: { type: String, trim: true, maxlength: MAX_GROUP_NAME },
    members: { type: [memberSchema], required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /**
     * Direct chats only: the two user ids, sorted and joined ("idA:idB"). A unique index on it
     * means two people can never end up with two separate direct chats, even if both press
     * "Message" at the same moment.
     */
    directKey: { type: String },
    /**
     * Per-chat message counter. Each new message takes lastSeq + 1 with an atomic $inc, so all
     * members agree on the order without trusting anyone's clock (ADR 0021).
     */
    lastSeq: { type: Number, default: 0 },
    /** Copy of the newest message, so the chat list needs no extra query per chat. */
    lastMessage: {
      type: new Schema(
        {
          seq: Number,
          sender: { type: Schema.Types.ObjectId, ref: 'User' },
          text: String,
          hasImage: Boolean,
          createdAt: Date,
        },
        { _id: false },
      ),
      default: null,
    },
    /** Sort key for the chat list: creation time, then the time of each new message. */
    lastMessageAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true },
);

// "My chats, most recently active first": the chat list query, cursor-paginated.
chatSchema.index({ 'members.user': 1, lastMessageAt: -1, _id: -1 });
// Partial index: uniqueness applies only to documents that HAVE a directKey (direct chats), so
// groups (no directKey) don't all collide on "missing".
chatSchema.index(
  { directKey: 1 },
  { unique: true, partialFilterExpression: { directKey: { $type: 'string' } } },
);

export type ChatDoc = HydratedDocument<InferSchemaType<typeof chatSchema>>;
export const Chat = model('Chat', chatSchema);

export function directKeyOf(a: string, b: string): string {
  return [a, b].sort().join(':');
}
