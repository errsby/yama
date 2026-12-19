import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  // The dev proxy follows the API ports in .env (dev checkout: 3201/3202), so `vite` never talks to live.
  const env = loadEnv(mode, process.cwd(), '');
  const apiPort = env.PORT || '3001';
  const curatorPort = env.PORT_CURATOR || '3002';
  return {
    base: './',
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          main: resolve(__dirname, 'index.html'),
          curator: resolve(__dirname, 'curator.html'),
        },
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api/curator': {
          target: `http://localhost:${curatorPort}`,
          changeOrigin: true,
        },
        '/api': {
          target: `http://localhost:${apiPort}`,
          changeOrigin: true,
        },
      },
    },
  };
});
