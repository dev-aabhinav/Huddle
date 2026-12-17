import { Router } from 'express';
import { authUserId } from '../middleware/requireAuth.js';
import { paginationQuery } from '../schemas/users.js';
import type { NotificationService } from '../services/notifications.js';

/** /api/notifications: the list behind the bell icon. New ones are also pushed over the socket. */
export function createNotificationRouter(deps: { notifications: NotificationService }): Router {
  const { notifications } = deps;
  const router = Router();

  router.get('/', async (req, res) => {
    const { limit, cursor } = paginationQuery.parse(req.query);
    res.json(await notifications.list(authUserId(req), limit, cursor));
  });

  router.get('/unread-count', async (req, res) => {
    res.json({ count: await notifications.unreadCount(authUserId(req)) });
  });

  router.post('/read', async (req, res) => {
    await notifications.markAllRead(authUserId(req));
    res.status(204).end();
  });

  return router;
}
