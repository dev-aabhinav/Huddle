/**
 * Counts the REST endpoints by reading them from the real Express app, so the number in the docs
 * is generated, never hand-counted. Prints every METHOD /path, then the totals.
 *
 * Run (repo root; no database needed, nothing listens on a port):
 *   npx tsx bench/endpoint-count.mts
 *
 * How: Express 5 does not keep the mount path ("/api/chats") on its router layers, so this
 * script wraps Router.prototype.use to note the path on each layer while buildApp() wires the
 * app, then walks the layer tree: a layer with a `route` is an endpoint (one per HTTP method);
 * a layer with its own `stack` is a mounted router to walk into.
 */
import express from 'express';
import { buildApp } from '../server/src/app.js';
import { loadEnv } from '../server/src/config/env.js';
import { createLogger } from '../server/src/lib/logger.js';
import { ConsoleEmailSender } from '../server/src/services/email/index.js';

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
  handle: { stack?: Layer[] };
  mountPath?: string;
}

// Express 5's `express.Router` is the router package's Router; app.use() goes through its `use`.
const proto = express.Router as unknown as {
  prototype: { use: (...args: unknown[]) => unknown; stack: Layer[] };
};
const originalUse = proto.prototype.use;
proto.prototype.use = function (this: { stack: Layer[] }, ...args: unknown[]) {
  const before = this.stack.length;
  const result = originalUse.apply(this, args);
  const path = typeof args[0] === 'string' ? args[0] : '';
  for (const layer of this.stack.slice(before)) layer.mountPath = path;
  return result;
};

// Dummy values: the app is only built, never started. No real secret appears here.
const env = loadEnv({
  NODE_ENV: 'test',
  MONGO_URL: 'mongodb://localhost:27017/unused',
  CLIENT_ORIGIN: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
  JWT_ACCESS_SECRET: 'endpoint-count-dummy-secret-0123456789abcdef',
  CODE_HASH_SECRET: 'endpoint-count-dummy-secret-abcdef0123456789',
});
const logger = createLogger({ level: 'silent' });
const { app } = buildApp({ env, logger, email: new ConsoleEmailSender(logger), media: null });
proto.prototype.use = originalUse;

const endpoints: string[] = [];
function walk(stack: Layer[], prefix: string): void {
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        const path = layer.route.path === '/' && prefix ? prefix : prefix + layer.route.path;
        endpoints.push(`${method.toUpperCase().padEnd(6)} ${path}`);
      }
    } else if (layer.handle.stack) {
      walk(layer.handle.stack, prefix + (layer.mountPath ?? ''));
    }
  }
}
walk((app as unknown as { router: { stack: Layer[] } }).router.stack, '');

const byArea = new Map<string, number>();
for (const e of endpoints) {
  const area = e.split(/\s+/)[1].split('/')[2] ?? '';
  byArea.set(area, (byArea.get(area) ?? 0) + 1);
}
console.log(endpoints.join('\n'));
console.log('\nBy area:', Object.fromEntries(byArea));
console.log(`Total REST endpoints (method + path): ${endpoints.length}`);
