import { Router } from 'express';
import type { createUserRateLimiters } from '../middleware/rateLimits.js';
import { authUserId } from '../middleware/requireAuth.js';
import { optionalImages } from '../middleware/upload.js';
import {
  createDirectSchema,
  createGroupSchema,
  messagesQuery,
  readBodySchema,
  sendMessageBodySchema,
} from '../schemas/chats.js';
import { idParams, paginationQuery } from '../schemas/users.js';
import type { ChatService } from '../services/chats.js';

/**
 * /api/chats. REST covers loading (lists, history, catch-up) and image messages; live events go
 * over the socket (ADR 0006: "REST loads, sockets notify").
 */
export function createChatRouter(deps: {
  chats: ChatService;
  limits: ReturnType<typeof createUserRateLimiters>;
}): Router {
  const { chats, limits } = deps;
  const router = Router();

  router.get('/', async (req, res) => {
    const { limit, cursor } = paginationQuery.parse(req.query);
    res.json(await chats.list(authUserId(req), limit, cursor));
  });

  // Get-or-create: 201 the first time, 200 when the chat already existed.
  router.post('/direct', async (req, res) => {
    const { username } = createDirectSchema.parse(req.body);
    const { chat, created } = await chats.openDirect(authUserId(req), username);
    res.status(created ? 201 : 200).json({ chat });
  });

  router.post('/group', async (req, res) => {
    const { name, memberIds } = createGroupSchema.parse(req.body);
    res.status(201).json({ chat: await chats.createGroup(authUserId(req), name, memberIds) });
  });

  router.get('/:id', async (req, res) => {
    const { id } = idParams.parse(req.params);
    res.json({ chat: await chats.get(authUserId(req), id) });
  });

  router.get('/:id/messages', async (req, res) => {
    const { id } = idParams.parse(req.params);
    res.json(await chats.messages(authUserId(req), id, messagesQuery.parse(req.query)));
  });

  /**
   * Send a message over HTTP: used for image messages (multipart, field `image`) and as a
   * fallback for text. Same idempotency rules as the socket: a retry with the same
   * clientMessageId returns the stored message with 200 instead of 201.
   */
  router.post(
    '/:id/messages',
    limits.uploads,
    ...optionalImages('image', 1, ['jpeg', 'png', 'webp', 'gif']),
    async (req, res) => {
      const { id } = idParams.parse(req.params);
      const body = sendMessageBodySchema.parse(req.body ?? {});
      const file = Array.isArray(req.files) ? req.files[0] : undefined;
      const { message, duplicate } = await chats.send(authUserId(req), id, {
        clientMessageId: body.clientMessageId,
        text: body.text,
        image: file?.buffer,
      });
      res.status(duplicate ? 200 : 201).json({ message });
    },
  );

  // Receipts over HTTP too (the socket is the usual path): useful when a tab has no socket.
  router.post('/:id/read', async (req, res) => {
    const { id } = idParams.parse(req.params);
    const { seq } = readBodySchema.parse(req.body);
    await chats.markReceipt(authUserId(req), id, seq, 'read');
    res.status(204).end();
  });

  router.post('/:id/leave', async (req, res) => {
    const { id } = idParams.parse(req.params);
    await chats.leave(authUserId(req), id);
    res.status(204).end();
  });

  return router;
}
