import { Router } from 'express';
import { pingMongo } from '../db/mongo.js';

/**
 * Health checks, used by the hosting platform and the load balancer (not by users).
 *
 * - GET /api/health        "liveness":  is the Node process up and able to answer HTTP?
 * - GET /api/health/ready  "readiness": can it do real work, i.e. can it reach MongoDB?
 *
 * They are separate on purpose: if MongoDB is down, restarting the API (what a failed
 * liveness check triggers) would not fix anything, but the load balancer should stop
 * sending it traffic (what a failed readiness check triggers).
 */
export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
});

healthRouter.get('/ready', async (_req, res) => {
  const mongoOk = await pingMongo();
  // 503 Service Unavailable tells the caller "temporarily cannot serve, try again later".
  res.status(mongoOk ? 200 : 503).json({
    status: mongoOk ? 'ready' : 'not_ready',
    checks: { mongo: mongoOk ? 'up' : 'down' },
  });
});
