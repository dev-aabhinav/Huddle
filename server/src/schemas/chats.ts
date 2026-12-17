import { z } from 'zod';
import { MAX_GROUP_MEMBERS, MAX_GROUP_NAME } from '../models/Chat.js';
import { MAX_MESSAGE_TEXT } from '../models/Message.js';
import { usernameField } from './auth.js';
import { objectIdField } from './users.js';

export const createDirectSchema = z.object({ username: usernameField });

export const createGroupSchema = z.object({
  name: z.string().trim().min(1, 'Give the group a name').max(MAX_GROUP_NAME),
  // Other members (the creator is added automatically), so at most MAX - 1.
  memberIds: z
    .array(objectIdField)
    .min(1, 'Add at least one friend')
    .max(MAX_GROUP_MEMBERS - 1, `A group holds at most ${MAX_GROUP_MEMBERS} people`),
});

/**
 * The idempotency key from the client: a UUID (crypto.randomUUID() in the browser). Any string of
 * a sane length would work; requiring a UUID catches client bugs early.
 */
export const clientMessageIdField = z.uuid();

export const messageTextField = z.string().trim().max(MAX_MESSAGE_TEXT);

/** A text message, sent over the socket or as JSON to POST /api/chats/:id/messages. */
export const sendMessageSchema = z.object({
  chatId: objectIdField,
  clientMessageId: clientMessageIdField,
  text: messageTextField.min(1, 'Message is empty'),
});

/** POST /api/chats/:id/messages body: multipart fields or JSON. Text is optional with an image. */
export const sendMessageBodySchema = z.object({
  clientMessageId: clientMessageIdField,
  text: messageTextField.default(''),
});

/** Receipts: "I have received / read everything up to seq N". */
export const receiptSchema = z.object({
  chatId: objectIdField,
  seq: z.number().int().min(1),
});

export const typingSchema = z.object({ chatId: objectIdField, typing: z.boolean() });

export const presenceQuerySchema = z.object({
  userIds: z.array(objectIdField).max(200),
});

/**
 * GET /api/chats/:id/messages. `before=N` pages back through history (newest first); `after=N`
 * fetches what was missed while offline (oldest first). Only one of them at a time.
 */
export const messagesQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    before: z.coerce.number().int().min(1).optional(),
    after: z.coerce.number().int().min(0).optional(),
  })
  .refine((q) => q.before === undefined || q.after === undefined, {
    message: 'Use either before or after, not both',
  });

export const readBodySchema = z.object({ seq: z.number().int().min(1) });
