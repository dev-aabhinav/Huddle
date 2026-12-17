/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // In development the browser calls /api/... on the Vite dev server (same origin), and
    // Vite forwards it to the API on port 4000. Production does the same thing with a
    // Vercel rewrite. Keeping the API same-origin lets the refresh-token cookie be a
    // first-party cookie (see docs/adr/0011-token-storage.md).
    proxy: {
      '/api': 'http://localhost:4000',
      // Socket.IO in development: forward the WebSocket upgrade too (ws: true).
      '/socket.io': { target: 'http://localhost:4000', ws: true },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
});
