import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolveStreamTarget } from './netlify/functions/_streamResolver.mjs';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'resolve-stream-dev',
      configureServer(server) {
        server.middlewares.use('/api/resolve-stream', async (req, res) => {
          const urlObj = new URL(req.url, 'http://localhost');
          const result = await resolveStreamTarget(urlObj.searchParams.get('url'));
          res.statusCode = result.status;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', result.cacheControl || 'no-store');
          res.end(JSON.stringify(result.body));
        });
      }
    }
  ],
  server: {
    port: 3000,
    open: true
  }
});
