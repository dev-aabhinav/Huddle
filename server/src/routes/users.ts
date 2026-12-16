import { Router } from 'express';
import type { createUserRateLimiters } from '../middleware/rateLimits.js';
import { authUserId } from '../middleware/requireAuth.js';
import { singleImage } from '../middleware/upload.js';
import {
  paginationQuery,
  searchQuery,
  updateProfileSchema,
  usernameParams,
} from '../schemas/users.js';
import type { FriendService } from '../services/friends.js';
import type { PostService } from '../services/posts.js';
import type { UserService } from '../services/users.js';

/** /api/users: profiles, search, avatar. Every route requires login (applied in app.ts). */
export function createUserRouter(deps: {
  users: UserService;
  friends: FriendService;
  posts: PostService;
  limits: ReturnType<typeof createUserRateLimiters>;
}): Router {
  const { users, friends, posts, limits } = deps;
  const router = Router();

  // Express matches routes in the order they are registered, so fixed paths like /search and
  // /me come before /:username (otherwise "search" would be treated as a username).
  router.get('/search', async (req, res) => {
    const { q, limit, cursor } = searchQuery.parse(req.query);
    res.json(await users.search(authUserId(req), q, limit, cursor));
  });

  router.patch('/me', async (req, res) => {
    res.json({ user: await users.updateMe(authUserId(req), updateProfileSchema.parse(req.body)) });
  });

  // PUT: "replace my avatar with this one", repeated calls give the same end state.
  router.put(
    '/me/avatar',
    limits.uploads,
    ...singleImage('avatar', ['jpeg', 'png', 'webp']),
    async (req, res) => {
      // singleImage guarantees req.file exists and is a real image.
      res.json({ user: await users.setAvatar(authUserId(req), req.file!.buffer) });
    },
  );

  router.delete('/me/avatar', async (req, res) => {
    res.json({ user: await users.removeAvatar(authUserId(req)) });
  });

  router.get('/:username', async (req, res) => {
    const { username } = usernameParams.parse(req.params);
    res.json(await users.getProfile(authUserId(req), username));
  });

  router.get('/:username/friends', async (req, res) => {
    const { username } = usernameParams.parse(req.params);
    const { limit, cursor } = paginationQuery.parse(req.query);
    res.json(await friends.listOf(authUserId(req), username, limit, cursor));
  });

  router.get('/:username/posts', async (req, res) => {
    const { username } = usernameParams.parse(req.params);
    const { limit, cursor } = paginationQuery.parse(req.query);
    res.json(await posts.listByUser(authUserId(req), username, limit, cursor));
  });

  return router;
}
