import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

function attendifyLocalApiPlugin(): Plugin {
  return {
    name: 'attendify-local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) {
          return next();
        }
        try {
          const mod = await server.ssrLoadModule('/server/router.ts');
          await mod.dispatchApiRequest(req.url, req, res);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Local API execution failed',
            })
          );
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [
    attendifyLocalApiPlugin(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'],
      manifest: {
        name: 'Attendify — Smart Attendance Management',
        short_name: 'Attendify',
        description:
          'Manage classroom attendance digitally, track academic participation, and stay informed through one centralized platform.',
        theme_color: '#4F46E5',
        background_color: '#F8FAFC',
        display: 'standalone',
        orientation: 'portrait-primary',
        scope: '/',
        start_url: '/',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: '/icons/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        globPatterns: ['index.html', 'manifest.webmanifest', 'theme-init.js', 'icons/*.{png,svg}', 'assets/index-*.{js,css}', 'assets/vendor-react-*.js'],
        globIgnores: [
          '**/vendor-export*.js',
          '**/vendor-charts*.js',
          '**/vendor-monitoring*.js',
          '**/vendor-firebase*.js',
          '**/Admin*.js',
          '**/HodAndParentPages*.js',
          '**/TeacherEnterprisePages*.js',
        ],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/functions\//, /^\/assets\//, /\.[a-zA-Z0-9]+$/],
        // Security: Never cache API routes, auth cookies, tokens, or private student records
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'attendify-pages-v1',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 10, maxAgeSeconds: 24 * 60 * 60 },
            },
          },
          {
            urlPattern: ({ url }) =>
              url.pathname.startsWith('/api/') ||
              url.hostname.includes('supabase.co') ||
              url.hostname.includes('brevo.com') ||
              url.pathname.startsWith('/rest/') ||
              url.pathname.startsWith('/auth/') ||
              url.pathname.startsWith('/realtime/') ||
              url.pathname.startsWith('/functions/') ||
              url.pathname.startsWith('/storage/'),
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ url, request }) =>
              url.origin === self.location.origin &&
              url.pathname.startsWith('/assets/') &&
              ['script', 'style'].includes(request.destination),
            handler: 'CacheFirst',
            options: {
              cacheName: 'attendify-static-assets-v1',
              expiration: { maxEntries: 60, maxAgeSeconds: 30 * 24 * 60 * 60 },
            },
          },
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normId = id.replace(/\\/g, '/');
          // Keep Rollup's CJS/preload helpers inside vendor-react so leaf chunks never create circular imports back into React
          if (normId.includes('commonjsHelpers') || normId.includes('preload-helper')) {
            return 'vendor-react';
          }
          if (normId.includes('/node_modules/')) {
            if (
              normId.includes('/node_modules/react/') ||
              normId.includes('/node_modules/react-dom/') ||
              normId.includes('/node_modules/scheduler/') ||
              normId.includes('/node_modules/react-router') ||
              normId.includes('/node_modules/react-is/') ||
              normId.includes('/node_modules/prop-types/') ||
              normId.includes('/node_modules/use-sync-external-store/')
            ) {
              return 'vendor-react';
            }
            if (normId.includes('/node_modules/@sentry/')) {
              return 'vendor-monitoring';
            }
            if (normId.includes('/node_modules/firebase/') || normId.includes('/node_modules/@firebase/')) {
              return 'vendor-firebase';
            }
            if (normId.includes('/node_modules/@tanstack/react-query')) {
              return 'vendor-query';
            }
            if (normId.includes('/node_modules/@supabase/')) {
              return 'vendor-supabase';
            }
            if (normId.includes('/node_modules/recharts/') || normId.includes('/node_modules/d3-') || normId.includes('/node_modules/victory-vendor/')) {
              return 'vendor-charts';
            }
            if (normId.includes('/node_modules/jspdf/') || normId.includes('/node_modules/html2canvas/')) {
              return 'vendor-export';
            }
          }
          return undefined;
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    exclude: ['tests/e2e/**', '**/node_modules/**', '**/.next/**', '**/.amplify/**', 'dist/**'],
    css: true,
  },
});
