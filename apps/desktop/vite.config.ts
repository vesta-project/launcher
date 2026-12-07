import { defineConfig, type Plugin } from 'vite';
import solid from '@solidjs/vite-plugin';
import { readFile } from 'node:fs/promises';

// DEMO (VES-241): dev server only. Serves the pack viewer window's own page, which loads the
// viewer without the rest of the launcher (its modules and stylesheets). No effect on builds.
const packViewerDemoPage: Plugin = {
  name: 'pack-viewer-demo-page',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url?.startsWith('/pack-viewer-demo.html')) return next();
      try {
        const page = await readFile(new URL('./src/features/pack-viewer-demo/window.html', import.meta.url), 'utf8');
        res.setHeader('Content-Type', 'text/html');
        res.end(await server.transformIndexHtml(req.url, page));
      } catch (error) {
        next(error);
      }
    });
  },
};

export default defineConfig({
  // Turnkey client mode: no index.html and no mount file — the plugin generates
  // the entries around src/App.tsx (wrapped in src/Document.tsx) and `vite build`
  // prerenders the shell into a purely static dist/client.
  plugins: [
    packViewerDemoPage, // DEMO (VES-241)
    solid({ start: true, diagnostics: true }), // add `ssr: true` for streaming SSR
  ],
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    port: 1430,
    strictPort: true,
  },
  build: {
    target: 'esnext',
    assetsInlineLimit: 0,
  },
});
