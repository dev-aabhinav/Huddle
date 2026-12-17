import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export const MAX_MESSAGE_TEXT = 2000;

const messageSchema = new Schema(
  {
    chat: { type: Schema.Types.ObjectId, ref: 'Chat', required: true },
    /** Position in the chat, from the chat's counter. Defines the order everyone sees. */
    seq: { type: Number, required: true },
    sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /**
     * A UUID made by the sender's app BEFORE sending. If the connection drops and the app sends
     * again, the same id arrives twice; the unique index below turns the second insert into a
     * "duplicate key" error, and we return the message already saved (ADR 0021: at-least-once
     * sending + idempotent storage = no duplicates).
     */
    clientMessageId: { type: String, required: true },
    text: { type: String, default: '', maxlength: MAX_MESSAGE_TEXT },
    imagePublicId: { type: String, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// History pages ("before seq N", "after seq N") walk this index; unique, so one seq = one message.
messageSchema.index({ chat: 1, seq: -1 }, { unique: true });
// Idempotency key for retries.
messageSchema.index({ sender: 1, clientMessageId: 1 }, { unique: true });

export type MessageDoc = HydratedDocument<InferSchemaType<typeof messageSchema>>;
export const Message = model('Message', messageSchema);
