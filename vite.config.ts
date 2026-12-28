import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  const rawBase = (process.env.VITE_BASE_PATH || '/').trim();
  const basePath =
    !rawBase || rawBase === '/' || rawBase === './'
      ? '/'
      : `${rawBase.startsWith('/') ? rawBase : `/${rawBase}`}`.replace(/\/?$/, '/');

  return {
    base: basePath,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: basePath,
          name: 'Bhasha Library — Reader & Audiobook Studio',
          short_name: 'BhashaLib',
          description: 'Offline-capable multi-language book translator, reader, and continuous Neural Voice audiobook studio.',
          theme_color: '#FBF9F5',
          background_color: '#FBF9F5',
          display: 'standalone',
          start_url: basePath,
          scope: basePath,
          icons: [
            {
              src: `${basePath}pwa-192x192.png`,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${basePath}pwa-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${basePath}pwa-maskable-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,mjs}'],
          maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
          navigateFallback: null,
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          navigateFallbackDenylist: [/^\/api\//, /^\/pdfjs\//],
          runtimeCaching: [
            {
              urlPattern: ({request}) => request.mode === 'navigate',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'bhashabook-pages-v1',
                networkTimeoutSeconds: 3,
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^\/pdfjs\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'bhashabook-pdfjs-assets-v1',
                expiration: {
                  maxEntries: 250,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^\/api\/(?:world-search|world-suggest|searchBooksProxy)(?:\?.*)?$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'bhashabook-search-api-v1',
                networkTimeoutSeconds: 2,
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^\/api\/(?:resolve-book-formats|quick-preview|extract-metadata|resolve-ia)(?:\?.*)?$/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'bhashabook-formats-meta-v1',
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 60 * 60 * 24 * 14,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^\/api\/font-ttf(?:\?.*)?$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'bhashabook-fonts-v1',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^\/api\/tts(?:\?.*)?$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'bhashabook-tts-audio-v1',
                expiration: {
                  maxEntries: 600,
                  maxAgeSeconds: 60 * 60 * 24 * 60,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: ({request, url}) =>
                request.destination === 'image' &&
                !url.pathname.startsWith('/assets/') &&
                /^https?:/i.test(url.protocol),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'bhashabook-covers-v1',
                expiration: {
                  maxEntries: 160,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          const pdfjsDistRoot = path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist');
          const distPdfjsDir = path.resolve(distDir, 'pdfjs');
          if (fs.existsSync(distDir) && fs.existsSync(pdfjsDistRoot)) {
            fs.mkdirSync(distPdfjsDir, {recursive: true});
            const legacyWorkerSrc = path.join(pdfjsDistRoot, 'legacy/build/pdf.worker.min.mjs');
            const modernWorkerSrc = path.join(pdfjsDistRoot, 'build/pdf.worker.min.mjs');
            const workerSrc = fs.existsSync(legacyWorkerSrc) ? legacyWorkerSrc : modernWorkerSrc;
            if (fs.existsSync(workerSrc)) {
              fs.copyFileSync(workerSrc, path.join(distPdfjsDir, 'pdf.worker.min.mjs'));
            }
            for (const folder of ['wasm', 'cmaps', 'standard_fonts', 'iccs']) {
              const srcFolder = path.join(pdfjsDistRoot, folder);
              if (fs.existsSync(srcFolder)) {
                fs.cpSync(srcFolder, path.join(distPdfjsDir, folder), {recursive: true, force: true});
              }
            }
          }
        },
      },
    ],
    build: {
      target: 'es2022',
      cssCodeSplit: true,
      chunkSizeWarningLimit: 1400,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-pdfjs',
                test: /node_modules[\\/]pdfjs-dist[\\/]/,
                priority: 25,
              },
              {
                name: 'vendor-pdf-export',
                test: /node_modules[\\/](?:pdf-lib|@pdf-lib[\\/]fontkit|fontkit|pako|brotli|restructure|unicode-properties)[\\/]/,
                priority: 24,
              },
              {
                name: 'vendor-epub',
                test: /node_modules[\\/](?:epubjs|jszip)[\\/]/,
                priority: 23,
              },
              {
                name: 'vendor-firebase',
                test: /node_modules[\\/]@?firebase[\\/]/,
                priority: 22,
              },
              {
                name: 'vendor-genai',
                test: /node_modules[\\/]@google[\\/]genai[\\/]/,
                priority: 21,
              },
              {
                name: 'vendor-ui',
                test: /node_modules[\\/](?:lucide-react|motion|framer-motion)[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    resolve: {
      alias: [
        {find: '@', replacement: path.resolve(import.meta.dirname, '.')},
        {
          find: /^pdfjs-dist$/,
          replacement: path.resolve(import.meta.dirname, 'node_modules/pdfjs-dist/legacy/build/pdf.mjs'),
        },
      ],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
