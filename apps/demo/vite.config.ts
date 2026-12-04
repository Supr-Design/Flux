import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [{
    name: 'flux-distribution-licenses',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8') });
      this.emitFile({ type: 'asset', fileName: 'dash.all.min.js.LICENSE.txt', source: readFileSync(new URL('../../node_modules/dashjs/dist/modern/esm/dash.all.min.js.LICENSE.txt', import.meta.url), 'utf8') });
      this.emitFile({ type: 'asset', fileName: 'Apache-2.0.txt', source: readFileSync(new URL('../../licenses/Apache-2.0.txt', import.meta.url), 'utf8') });
    }
  }],
  base: './',
  build: { license: { fileName: "third-party-licenses.txt" } },
  resolve: {
    alias: {
      '@flux/core': path.resolve(__dirname, '../../packages/core/src'),
      '@flux/engine-native': path.resolve(__dirname, '../../packages/engine-native/src'),
      '@flux/engine-hls': path.resolve(__dirname, '../../packages/engine-hls/src'),
      '@flux/engine-dash': path.resolve(__dirname, '../../packages/engine-dash/src'),
      '@flux/ui-headless': path.resolve(__dirname, '../../packages/ui-headless/src'),
      '@flux/ui-default': path.resolve(__dirname, '../../packages/ui-default/src'),
      '@flux/theme-engine': path.resolve(__dirname, '../../packages/theme-engine/src'),
      '@flux/analytics': path.resolve(__dirname, '../../packages/analytics/src'),
      '@flux/devtools': path.resolve(__dirname, '../../packages/devtools/src'),
      '@flux/player': path.resolve(__dirname, '../../packages/player/src'),
    }
  },
  server: {
    port: 5173
  }
});
