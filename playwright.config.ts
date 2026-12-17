import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests: a real browser (Chromium) against the real API and the real Vite client.
 * Unit tests fake WebRTC; these are the only tests where two browsers really connect a call.
 *
 * Run: docker compose up -d mongo   (then)   npm run e2e
 */

import { E2E_MONGO_URL } from './e2e/env';

export default defineConfig({
  testDir: './e2e',
  // Calls involve two browsers talking to each other; one test at a time keeps timings honest.
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  // In CI: annotations on the run page, plus an HTML report kept when a test fails.
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'off',
    ...devices['Desktop Chrome'],
    // Chromium's built-in fake camera and microphone (a test pattern and a beep), and
    // auto-accepting the "allow camera?" prompt. No real devices are needed, so it runs in CI.
    launchOptions: {
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    },
    permissions: ['camera', 'microphone'],
  },
  // Playwright starts both servers, waits until they answer, and stops them afterwards.
  // Every variable is passed here, so a developer's server/.env is not used.
  webServer: [
    {
      command: 'npx tsx src/server.ts',
      cwd: path.join(import.meta.dirname, 'server'),
      url: 'http://localhost:4000/api/health',
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: 'development',
        PORT: '4000',
        LOG_LEVEL: 'warn',
        MONGO_URL: E2E_MONGO_URL,
        CLIENT_ORIGIN: 'http://localhost:5173',
        // Throwaway values for a local test run only.
        JWT_ACCESS_SECRET: 'e2e-only-jwt-secret-0123456789abcdefghijkl',
        CODE_HASH_SECRET: 'e2e-only-code-secret-0123456789abcdefghijk',
        EMAIL_PROVIDER: 'console',
        // Optional relay: set E2E_TURN_URLS and E2E_TURN_SECRET to test through coturn.
        TURN_URLS: process.env.E2E_TURN_URLS ?? '',
        TURN_SECRET: process.env.E2E_TURN_SECRET ?? '',
      },
    },
    {
      command: 'npx vite --port 5173 --strictPort',
      cwd: path.join(import.meta.dirname, 'client'),
      url: 'http://localhost:5173',
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        // "relay" makes the browser use only TURN candidates: proves the relay path works.
        VITE_ICE_TRANSPORT_POLICY: process.env.E2E_ICE_TRANSPORT_POLICY ?? 'all',
      },
    },
  ],
});
