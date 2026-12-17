import { Router } from 'express';
import { pingMongo } from '../db/mongo.js';
import { pingRedis, type RedisConnections } from '../db/redis.js';

/**
 * Health checks, used by the hosting platform and the load balancer (not by users).
 *
 * - GET /api/health        "liveness":  is the Node process up and able to answer HTTP?
 * - GET /api/health/ready  "readiness": can it do real work, i.e. reach MongoDB (and Redis, if used)?
 *
 * They are separate on purpose: if MongoDB is down, restarting the API (what a failed
 * liveness check triggers) would not fix anything, but the load balancer should stop
 * sending it traffic (what a failed readiness check triggers).
 */
export function createHealthRouter(deps: { redis?: RedisConnections | null } = {}): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
  });

  router.get('/ready', async (_req, res) => {
    const mongoOk = await pingMongo();
    // Redis is checked only when this instance is configured to use it (ADR 0031): without it,
    // presence and shared rate limits break, so the instance should not take traffic.
    const redisOk = deps.redis ? await pingRedis(deps.redis.client) : null;
    const ready = mongoOk && redisOk !== false;
    // 503 Service Unavailable tells the caller "temporarily cannot serve, try again later".
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      checks: {
        mongo: mongoOk ? 'up' : 'down',
        ...(redisOk === null ? {} : { redis: redisOk ? 'up' : 'down' }),
      },
    });
  });

  return router;
}
