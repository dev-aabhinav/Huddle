import { defineConfig } from '@playwright/test';
import base from '../playwright.config';

// Same browsers and servers as the e2e tests, but runs only the call setup benchmark.
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'call-setup.bench.ts',
  retries: 0,
  reporter: 'list',
});
