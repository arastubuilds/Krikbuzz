import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '/api': server, '/ws': { target: server, ws: true } },
  },
});
