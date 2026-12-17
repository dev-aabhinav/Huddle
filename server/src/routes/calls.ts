import { Router } from 'express';
import type { Env } from '../config/env.js';
import { authUserId } from '../middleware/requireAuth.js';
import { paginationQuery } from '../schemas/users.js';
import type { CallService } from '../services/calls.js';
import { iceServersFor } from '../services/iceServers.js';

/**
 * Calls over REST: history and ICE servers. Ringing, answering and the WebRTC setup itself go
 * over Socket.IO (docs/SOCKET_EVENTS.md).
 */
export function createCallRouter(deps: { calls: CallService; env: Env }): Router {
  const { calls, env } = deps;
  const router = Router();

  router.get('/', async (req, res) => {
    const { limit, cursor } = paginationQuery.parse(req.query);
    res.json(await calls.list(authUserId(req), limit, cursor));
  });

  /**
   * STUN/TURN servers for RTCPeerConnection, with short-lived TURN credentials (ADR 0009).
   * Logged-in users only, so strangers can't use our TURN relay. Never cached by the browser:
   * the credentials expire.
   */
  router.get('/ice-servers', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(iceServersFor(env, authUserId(req)));
  });

  return router;
}
