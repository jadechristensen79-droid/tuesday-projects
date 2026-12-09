import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` serves the UI only; API calls proxy to `wrangler pages dev` on 8788.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:8788' } },
  test: { environment: 'node' },
} as never);
