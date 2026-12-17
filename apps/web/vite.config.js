import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    // The lazily loaded map chunk is MapLibre GL itself (about 1 MB minified, 300 kB gzipped).
    chunkSizeWarningLimit: 1200,
  },
  test: {
    environment: 'jsdom',
  },
  server: {
    proxy: {
      // API_PROXY_TARGET lets a second checkout run its API on another port.
      '/v1': process.env.API_PROXY_TARGET ?? 'http://localhost:4000',
    },
  },
});
