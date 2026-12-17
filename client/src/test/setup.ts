// Adds DOM matchers such as expect(element).toBeInTheDocument() to Vitest's expect,
// and unmounts rendered components after each test so tests stay independent.
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from './server';

// Any request without a handler fails the test loudly instead of silently hitting the network.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers(); // drop per-test overrides
  localStorage.clear();
  document.documentElement.classList.remove('dark');
});
afterAll(() => server.close());
