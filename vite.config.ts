import { defineConfig } from 'vite';

// GitHub Pages serves the site from /toronto-map/
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/toronto-map/' : '/',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1000 },
  server: { host: true },
}));
