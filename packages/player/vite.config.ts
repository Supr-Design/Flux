import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const playback = process.env.FLUX_PLAYBACK_ONLY === '1';
export default defineConfig({
  plugins: [{
    name: 'flux-distribution-licenses',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8') });
      this.emitFile({ type: 'asset', fileName: 'dash.all.min.js.LICENSE.txt', source: readFileSync(new URL('../../node_modules/dashjs/dist/modern/esm/dash.all.min.js.LICENSE.txt', import.meta.url), 'utf8') });
      this.emitFile({ type: 'asset', fileName: 'Apache-2.0.txt', source: readFileSync(new URL('../../licenses/Apache-2.0.txt', import.meta.url), 'utf8') });
    }
  }],
  build: {
    license: { fileName: "third-party-licenses.txt" },
    outDir: 'dist',
    emptyOutDir: false,
    cssCodeSplit: false,
    lib: {
      entry: resolve(__dirname, playback ? 'src/playback.ts' : 'src/browser.ts'),
      name: 'Flux',
      formats: playback ? ['es'] : ['es', 'umd'],
      fileName: (format) => playback ? 'playback.js' : `flux-player.${format}.js`
    },
    rollupOptions: {
      output: {
        minify: true,
        assetFileNames: (assetInfo) => {
          if (assetInfo.name?.endsWith('.css')) {
            return 'styles.css';
          }
          return 'assets/[name]-[hash][extname]';
        }
      }
    }
  }
});
