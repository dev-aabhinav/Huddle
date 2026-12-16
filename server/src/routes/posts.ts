import { Router } from 'express';
import type { createUserRateLimiters } from '../middleware/rateLimits.js';
import { authUserId } from '../middleware/requireAuth.js';
import { optionalImages } from '../middleware/upload.js';
import { MAX_POST_IMAGES } from '../models/Post.js';
import { commentParams, createCommentSchema, createPostSchema } from '../schemas/posts.js';
import { idParams, paginationQuery } from '../schemas/users.js';
import type { PostService } from '../services/posts.js';

/** /api/posts: feed, posts, likes, comments. Login required (app.ts). */
export function createPostRouter(deps: {
  posts: PostService;
  limits: ReturnType<typeof createUserRateLimiters>;
}): Router {
  const { posts, limits } = deps;
  const router = Router();

  router.get('/feed', async (req, res) => {
    const { limit, cursor } = paginationQuery.parse(req.query);
    res.json(await posts.feed(authUserId(req), limit, cursor));
  });

  // multipart/form-data with a `text` field and up to 4 files in `images`, or plain JSON { text }.
  router.post(
    '/',
    limits.uploads,
    ...optionalImages('images', MAX_POST_IMAGES, ['jpeg', 'png', 'webp', 'gif']),
    async (req, res) => {
      // Express 5 leaves req.body undefined when a request has no body at all.
      const { text } = createPostSchema.parse(req.body ?? {});
      const files = Array.isArray(req.files) ? req.files.map((f) => f.buffer) : [];
      res.status(201).json({ post: await posts.create(authUserId(req), text, files) });
    },
  );

  router.get('/:id', async (req, res) => {
    const { id } = idParams.parse(req.params);
    res.json({ post: await posts.get(authUserId(req), id) });
  });

  router.delete('/:id', async (req, res) => {
    const { id } = idParams.parse(req.params);
    await posts.remove(authUserId(req), id);
    res.status(204).end();
  });

  // PUT/DELETE on "my like of this post": both idempotent, both return the new state.
  router.put('/:id/like', async (req, res) => {
    const { id } = idParams.parse(req.params);
    res.json(await posts.like(authUserId(req), id));
  });

  router.delete('/:id/like', async (req, res) => {
    const { id } = idParams.parse(req.params);
    res.json(await posts.unlike(authUserId(req), id));
  });

  router.get('/:id/comments', async (req, res) => {
    const { id } = idParams.parse(req.params);
    const { limit, cursor } = paginationQuery.parse(req.query);
    res.json(await posts.comments(authUserId(req), id, limit, cursor));
  });

  router.post('/:id/comments', async (req, res) => {
    const { id } = idParams.parse(req.params);
    const { text } = createCommentSchema.parse(req.body);
    res.status(201).json({ comment: await posts.addComment(authUserId(req), id, text) });
  });

  router.delete('/:id/comments/:commentId', async (req, res) => {
    const { id, commentId } = commentParams.parse(req.params);
    await posts.removeComment(authUserId(req), id, commentId);
    res.status(204).end();
  });

  return router;
}
