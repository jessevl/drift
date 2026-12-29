/**
 * @file vite.config.ts
 * @description Vite build and dev-server config: React, TanStack Router file routes, Tailwind, aliases, /api proxy.
 * Ported from planneer@a73f6b2:frontend/vite.config.ts
 *
 * The PWA plugin builds src/sw/sw.ts (injectManifest) and the web manifest; the precompress step then writes .br and .gz copies of the build. Ports come from DRIFT_BACKEND_PORT / DRIFT_FRONTEND_PORT (8090 / 3000).
 */
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'path';
import { VitePWA } from 'vite-plugin-pwa';
import { entryBundleGuard } from './frameer/src/build/bundleGuard';
import { FORBIDDEN } from './src/share/bundleGuard';
import { lucideDeepImports } from './src/build/lucideDeepImports';
import { precompress } from './src/build/precompress';

// DRIFT_BACKEND_PORT and DRIFT_FRONTEND_PORT let several checkouts (e2e runs in parallel worktrees) run side by side.
const backend = `http://localhost:${process.env.DRIFT_BACKEND_PORT ?? '8090'}`;

/**
 * Public links and file requests (`/s/<token>`, `/r/<token>`) are their own page, share.html, with a small bundle. In
 * development the dev server answers those addresses with it (the backend does in production, see server/static.go).
 */
function publicPages(): Plugin {
  return {
    name: 'drift-public-pages',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url ?? '';
        if (req.method === 'GET' && /^\/[sr]\/[A-Za-z0-9_-]+(\?.*)?$/.test(url)) req.url = '/share.html';
        next();
      });
    },
  };
}

/**
 * Excalidraw's fonts, served from `/excalidraw/fonts/` (the dev server) and copied into the build there. The app tells
 * Excalidraw to look there (features/whiteboards/excalidrawAssets.ts); its default is a public CDN, which a
 * self-hosted, offline-first app must not depend on. The CJK font (12 MB) is left out; text in it falls back to the
 * system font.
 */
function excalidrawFonts(): Plugin {
  const source = path.resolve(import.meta.dirname, 'node_modules/@excalidraw/excalidraw/dist/prod/fonts');
  const skipped = new Set(['Xiaolai']);
  const list = (dir: string, prefix = ''): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (prefix === '' && skipped.has(entry.name)) return [];
      return entry.isDirectory() ? list(path.join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`];
    });
  return {
    name: 'drift-excalidraw-fonts',
    configureServer(server) {
      server.middlewares.use('/excalidraw/fonts', (request, response, next) => {
        const file = path.join(source, decodeURIComponent((request.url ?? '').split('?')[0] ?? ''));
        if (!file.startsWith(source) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        response.setHeader('Content-Type', 'font/woff2');
        fs.createReadStream(file).pipe(response);
      });
    },
    generateBundle() {
      for (const name of list(source)) this.emitFile({ type: 'asset', fileName: `excalidraw/fonts/${name}`, source: fs.readFileSync(path.join(source, name)) });
    },
  };
}

export default defineConfig({
  plugins: [
    publicPages(),
    entryBundleGuard({
      name: 'drift-public-bundle-guard',
      entry: /share\.html$/,
      forbidden: FORBIDDEN,
      missingMessage: 'The public share entry (share.html) is not in the build, so its contents cannot be checked.',
      reachedMessage: 'The public share page must not load the app, the editor, Excalidraw or the sync engine at start, but its static imports reach',
    }),
    lucideDeepImports(),
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    excalidrawFonts(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/sw',
      filename: 'sw.ts',
      // The app registers the worker itself (app/pwa/usePWA.ts, workbox-window).
      injectRegister: false,
      registerType: 'prompt',
      manifest: {
        id: '/',
        name: 'Drift',
        short_name: 'Drift',
        description: 'A self-hosted workspace where everything is a file.',
        theme_color: '#E8705F',
        background_color: '#F5F4F1',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          // Windows shows the `any` icons as they are, so those have no backdrop; Android takes the maskable ones and iOS the apple-touch-icon.
          { src: '/icons/icon-no-backdrop-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-no-backdrop-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Long-pressing the installed app offers the sections, each with its glass picture (scripts/render-app-icons.mjs).
        shortcuts: [
          { name: 'Drive', url: '/drive', icons: [{ src: '/icons/shortcut-drive.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Photos', url: '/drive/photos', icons: [{ src: '/icons/shortcut-photos.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Pages', url: '/pages', icons: [{ src: '/icons/shortcut-pages.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Tasks', url: '/tasks', icons: [{ src: '/icons/shortcut-tasks.png', sizes: '192x192', type: 'image/png' }] },
        ],
        // Files from the share sheet: the worker keeps them and the app asks which folder they go to.
        share_target: {
          action: '/share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: { files: [{ name: 'files', accept: ['*/*'] }] },
        },
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
        // The in-browser office editor (BetterOffice) is not precached: its engines are tens of MB with their WebAssembly and are fetched on first use.
        // Only the Latin subsets of the bundled fonts are precached; the others load when a page needs them.
        globIgnores: ['share.html', 'assets/{Docx,Xlsx,Pptx}Pane-*', 'assets/{docxWorker,pptxSessionWorker,BuiltinOfficeEditor}-*', '**/*-(cyrillic|cyrillic-ext|greek|greek-ext|vietnamese|latin-ext)-*.woff2', 'icons/icon-dark-*.png', 'icons/icon-{72,96,128,144,152,167,384}.png'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      },
      // The worker also runs under `npm run dev`, which is how the e2e tests see it.
      devOptions: { enabled: true, type: 'module' },
    }),
    // Last: brotli and gzip copies of the finished build, which the Go server sends by Accept-Encoding.
    precompress(path.resolve(import.meta.dirname, 'node_modules/.cache/drift-precompress')),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '@frameer': path.resolve(import.meta.dirname, './frameer/src'),
    },
  },
  server: {
    port: Number(process.env.DRIFT_FRONTEND_PORT ?? 3000),
    strictPort: true,
    proxy: {
      // /api is the app API; /_ is the PocketBase admin UI.
      '/api': { target: backend, changeOrigin: true },
      '/_': { target: backend, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: { input: { main: path.resolve(import.meta.dirname, 'index.html'), share: path.resolve(import.meta.dirname, 'share.html') } },
  },
});
