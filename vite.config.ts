import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, searchForWorkspaceRoot, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version?: string };
const appVersion = pkg.version ?? '1.0.0';
const buildTime = new Date().toISOString();
const buildId = buildTime.replace(/[-:]/g, '').replace('T', '.').slice(0, 15);
const versionJsonPayload = `${JSON.stringify({ version: appVersion, buildId, buildTime }, null, 2)}\n`;

function versionManifestPlugin(): Plugin {
  return {
    name: 'weather-version-manifest',
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(versionJsonPayload);
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: versionJsonPayload,
      });
    },
  };
}

// node_modules may be a symlink to a local-disk install (the repo lives on a slow SMB share);
// allow the dev server to serve files from its real path.
function realNodeModules(): string[] {
  try {
    const dir = path.resolve(import.meta.dirname, 'node_modules');
    const real = fs.realpathSync(dir);
    return real === dir ? [] : [real];
  } catch {
    return [];
  }
}

export default defineConfig({
  server: {
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), ...realNodeModules()] },
  },
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_BUILD_ID__: JSON.stringify(buildId),
    __APP_BUILD_TIME__: JSON.stringify(buildTime),
  },
  plugins: [
    versionManifestPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'favicon-32.png', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'Weather',
        short_name: 'Weather',
        description: 'Fast personal weather forecasts with live radar, wind maps, and selectable weather models.',
        theme_color: '#48505B',
        background_color: '#192943',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        globIgnores: ['version.json'],
        navigateFallback: '/index.html',
        // `/__/*` are Firebase Hosting reserved URLs. authDomain is this origin, so the sign-in
        // handler, popup and auth iframe are navigations inside the SW scope — they must reach
        // the network, never the app shell. robots.txt, version.json, and force-refresh navigations likewise.
        navigateFallbackDenylist: [/^\/__\//, /^\/api\//, /^\/robots\.txt$/, /^\/version\.json$/, /[?&]_refresh=/],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
    }),
  ],
  build: {
    // firebase-firestore is ~540 kB minified (~160 kB gz) and cached by the SW; don't warn on it.
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'firebase-auth', test: /node_modules\/(@firebase\/auth|firebase\/auth)/ },
            { name: 'firebase-firestore', test: /node_modules\/(@firebase\/firestore|firebase\/firestore)/ },
            { name: 'firebase-core', test: /node_modules\/(@firebase|firebase)/ },
            { name: 'react-vendor', test: /node_modules\/(react|react-dom|scheduler)\// },
          ],
        },
      },
    },
  },
});
