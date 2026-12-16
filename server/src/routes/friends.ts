import { Router } from 'express';
import { authUserId } from '../middleware/requireAuth.js';
import { idParams, paginationQuery, sendRequestSchema, userIdParams } from '../schemas/users.js';
import type { FriendService } from '../services/friends.js';

/** /api/friends: friend list, requests, suggestions. Every route requires login (app.ts). */
export function createFriendRouter(deps: { friends: FriendService }): Router {
  const { friends } = deps;
  const router = Router();

  router.get('/', async (req, res) => {
    const { limit, cursor } = paginationQuery.parse(req.query);
    res.json(await friends.listMine(authUserId(req), limit, cursor));
  });

  router.get('/suggestions', async (req, res) => {
    res.json({ items: await friends.suggestions(authUserId(req)) });
  });

  router.get('/requests/incoming', async (req, res) => {
    res.json({ items: await friends.incoming(authUserId(req)) });
  });

  router.get('/requests/outgoing', async (req, res) => {
    res.json({ items: await friends.outgoing(authUserId(req)) });
  });

  router.post('/requests', async (req, res) => {
    const { username } = sendRequestSchema.parse(req.body);
    const result = await friends.send(authUserId(req), username);
    // 201 when a request was created; 200 when it turned straight into a friendship.
    res.status(result.status === 'pending' ? 201 : 200).json(result);
  });

  router.post('/requests/:id/accept', async (req, res) => {
    const { id } = idParams.parse(req.params);
    res.json(await friends.accept(authUserId(req), id));
  });

  router.post('/requests/:id/reject', async (req, res) => {
    const { id } = idParams.parse(req.params);
    await friends.reject(authUserId(req), id);
    res.status(204).end();
  });

  // DELETE on a request I sent = cancel it.
  router.delete('/requests/:id', async (req, res) => {
    const { id } = idParams.parse(req.params);
    await friends.cancel(authUserId(req), id);
    res.status(204).end();
  });

  router.delete('/:userId', async (req, res) => {
    const { userId } = userIdParams.parse(req.params);
    await friends.unfriend(authUserId(req), userId);
    res.status(204).end();
  });

  return router;
}
