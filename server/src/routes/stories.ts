import { Router } from 'express';
import type { createUserRateLimiters } from '../middleware/rateLimits.js';
import { authUserId } from '../middleware/requireAuth.js';
import { singleImage } from '../middleware/upload.js';
import { createStorySchema } from '../schemas/posts.js';
import { idParams } from '../schemas/users.js';
import type { StoryService } from '../services/stories.js';

/** /api/stories: 24-hour stories for friends. Login required (app.ts). */
export function createStoryRouter(deps: {
  stories: StoryService;
  limits: ReturnType<typeof createUserRateLimiters>;
}): Router {
  const { stories, limits } = deps;
  const router = Router();

  router.get('/', async (req, res) => {
    res.json({ items: await stories.tray(authUserId(req)) });
  });

  router.post(
    '/',
    limits.uploads,
    ...singleImage('image', ['jpeg', 'png', 'webp']),
    async (req, res) => {
      const { caption } = createStorySchema.parse(req.body ?? {});
      res
        .status(201)
        .json({ story: await stories.create(authUserId(req), req.file!.buffer, caption) });
    },
  );

  // POST, not GET: it changes state (adds me to the viewers), so it must not be a GET that
  // browsers, prefetchers or caches might send on their own.
  router.post('/:id/view', async (req, res) => {
    const { id } = idParams.parse(req.params);
    await stories.markSeen(authUserId(req), id);
    res.status(204).end();
  });

  router.get('/:id/viewers', async (req, res) => {
    const { id } = idParams.parse(req.params);
    res.json({ items: await stories.viewers(authUserId(req), id) });
  });

  router.delete('/:id', async (req, res) => {
    const { id } = idParams.parse(req.params);
    await stories.remove(authUserId(req), id);
    res.status(204).end();
  });

  return router;
}
