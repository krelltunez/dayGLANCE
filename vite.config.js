import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readFileSync } from 'fs'
import { safeRequest, SsrfError } from './api/_ssrfGuard.mjs'
import { readBody } from './api/_readBody.mjs'
import { BUILD_TARGET, CHUNK_SIZE_WARNING_LIMIT, PRECACHE_MAX_BYTES } from './vite.buildTarget.js'

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'))

// ---------------------------------------------------------------------------
// Dev-only middleware that replicates the Vercel serverless functions for
// /api/webdav-proxy/ and /api/calendar-proxy/ so `npm run dev` works
// identically to the deployed environment.
// ---------------------------------------------------------------------------
function devApiProxy() {
  function sendJson(res, status, obj) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  }

  return {
    name: 'dev-api-proxy',
    configureServer(server) {

      // ── /api/webdav-proxy/ ──────────────────────────────────────────────
      server.middlewares.use('/api/webdav-proxy', async (req, res) => {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, { 'Access-Control-Max-Age': '86400' });
          return res.end();
        }

        const targetUrl = new URL(req.url, 'http://localhost').searchParams.get('url');
        if (!targetUrl) return sendJson(res, 400, { error: 'Missing url parameter' });

        const headers = {};
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          headers['Content-Type'] = req.headers['content-type'] || 'application/octet-stream';
        }
        if (req.headers['x-webdav-auth']) headers['Authorization'] = req.headers['x-webdav-auth'];
        if (req.headers['depth'] !== undefined) headers['Depth'] = req.headers['depth'];
        // The sync engine's concurrency check (If-Match) and its idle gate
        // (If-None-Match, answered 304) both ride on these, as in the deployed
        // proxies.
        if (req.headers['if-match']) headers['If-Match'] = req.headers['if-match'];
        if (req.headers['if-none-match']) headers['If-None-Match'] = req.headers['if-none-match'];

        const body = (req.method !== 'GET' && req.method !== 'HEAD')
          ? await readBody(req) : undefined;

        // The dev server runs on the developer's own machine, so it takes the
        // SELF-HOST posture: private/LAN targets are reachable (you may well be
        // developing against a NAS or a container), metadata and reserved ranges
        // never are. Shared policy, redirect re-validation and connection
        // pinning, same as the other three proxies.
        try {
          const response = await safeRequest(targetUrl, {
            method: req.method, headers, body: body ?? null, allowPrivate: true,
          });
          const resHeaders = {
            'Content-Type': response.headers['content-type'] || 'text/plain',
            'Cache-Control': 'no-store',
          };
          if (response.headers.etag) resHeaders['ETag'] = response.headers.etag;
          res.writeHead(response.status, resHeaders);
          res.end(response.body);
        } catch (err) {
          if (err instanceof SsrfError) return sendJson(res, err.status, { error: err.message });
          sendJson(res, 502, { error: 'Failed to proxy WebDAV request' });
        }
      });

      // ── /api/calendar-proxy/ ────────────────────────────────────────────
      server.middlewares.use('/api/calendar-proxy', async (req, res) => {
        const targetUrl = new URL(req.url, 'http://localhost').searchParams.get('url');
        if (!targetUrl) return sendJson(res, 400, { error: 'Missing url parameter' });

        const fetchHeaders = { Accept: 'text/calendar, text/plain, */*' };
        if (req.headers['x-calendar-auth']) fetchHeaders['Authorization'] = req.headers['x-calendar-auth'];

        // Self-host posture, as above.
        try {
          const response = await safeRequest(targetUrl, {
            headers: fetchHeaders, allowPrivate: true,
          });
          res.writeHead(response.status, {
            'Content-Type': response.headers['content-type'] || 'text/plain',
            'Cache-Control': 'public, max-age=900, stale-while-revalidate=60',
          });
          res.end(response.body);
        } catch (err) {
          if (err instanceof SsrfError) return sendJson(res, err.status, { error: err.message });
          sendJson(res, 502, { error: 'Failed to fetch calendar' });
        }
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  define: {
    // Not an Electron MAS build; keeps the shared components' __MAS_BUILD__ reference defined.
    __MAS_BUILD__: 'false',
    __BUILD_TIMESTAMP__: JSON.stringify(new Date().toISOString()),
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5174,
  },
  build: {
    target: BUILD_TARGET,
    chunkSizeWarningLimit: CHUNK_SIZE_WARNING_LIMIT,
    sourcemap: false,
  },
  plugins: [
    devApiProxy(),
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'autoUpdate',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,png,ico,svg}'],
        globIgnores: ['**/service-worker.js'],
        maximumFileSizeToCacheInBytes: PRECACHE_MAX_BYTES,
      },
      manifest: {
        name: 'dayGLANCE',
        short_name: 'dayGLANCE',
        description: 'A beautiful time-blocking day planner with task management',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'any',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        url_handlers: [
          { origin: 'https://dayglance.app' },
        ],
      },
    }),
  ],
})
