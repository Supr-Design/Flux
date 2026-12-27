import { defineConfig } from 'vitest/config';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@flux/core': path.resolve(__dirname, 'packages/core/src'),
      '@flux/engine-native': path.resolve(__dirname, 'packages/engine-native/src'),
      '@flux/engine-hls': path.resolve(__dirname, 'packages/engine-hls/src'),
      '@flux/engine-dash': path.resolve(__dirname, 'packages/engine-dash/src'),
      '@flux/ui-headless': path.resolve(__dirname, 'packages/ui-headless/src'),
      '@flux/ui-default': path.resolve(__dirname, 'packages/ui-default/src'),
      '@flux/theme-engine': path.resolve(__dirname, 'packages/theme-engine/src'),
      '@flux/analytics': path.resolve(__dirname, 'packages/analytics/src'),
      '@flux/devtools': path.resolve(__dirname, 'packages/devtools/src'),
      '@flux/player': path.resolve(__dirname, 'packages/player/src')
    }
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'benchmarks/utils/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'apps/**'],
  }
});
