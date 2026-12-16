import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { connectTestDb, dropTestDb } from './helpers/db.js';
import { disconnectMongo } from '../src/db/mongo.js';

const app = createApp({ CLIENT_ORIGIN: 'http://localhost:5173' });

describe('health routes', () => {
  beforeAll(connectTestDb);
  afterAll(dropTestDb);

  it('GET /api/health returns ok (liveness)', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(typeof res.body.uptimeSeconds).toBe('number');
  });

  it('GET /api/health/ready returns 200 when MongoDB answers a ping', async () => {
    const res = await request(app).get('/api/health/ready');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready', checks: { mongo: 'up' } });
  });

  it('sends security headers from helmet and the CORS header for the client origin', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('unknown routes get a JSON 404', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('readiness when MongoDB is unreachable', () => {
  it('GET /api/health/ready returns 503', async () => {
    // No connection is open in this block, which is what the app sees when MongoDB is down.
    await disconnectMongo();
    const res = await request(app).get('/api/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.checks.mongo).toBe('down');
  });
});
