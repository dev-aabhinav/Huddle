import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Each test file gets its own MongoDB database (see test/helpers/db.ts), so files can
    // safely run in parallel worker processes without seeing each other's data.
    fileParallelism: true,
    testTimeout: 10_000,
  },
});
