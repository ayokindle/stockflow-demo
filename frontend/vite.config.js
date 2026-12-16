import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Express serves ../client. That folder is generated, so never edit it by hand.
  build: { outDir: '../client', emptyOutDir: true },
  server: { proxy: { '/api': 'http://localhost:3001' } },
  test: { environment: 'jsdom' }
});
