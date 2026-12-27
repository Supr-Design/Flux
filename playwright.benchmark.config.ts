import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/benchmark',
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { open: 'never' }]
  ],
  // 20 iterations × 4 players × ~12s per run ≈ 960s; give plenty of headroom.
  timeout: 1_200_000,
  use: {
    baseURL: 'http://localhost:5180',
    trace: 'off',
    actionTimeout: 1_200_000,
    navigationTimeout: 60_000
  },
  projects: [
    {
      name: process.env.BENCH_BROWSER === 'firefox' ? 'firefox' : 'chromium',
      use: { ...devices[process.env.BENCH_BROWSER === 'firefox' ? 'Desktop Firefox' : 'Desktop Chrome'],
        viewport: { width: 1280, height: 720 } }
    }
  ],
  webServer: {
    command: 'npm run build:benchmark && cd apps/benchmark-dashboard && ../../node_modules/.bin/vite preview --port 5180 --strictPort',
    url: 'http://localhost:5180',
    reuseExistingServer: false
  }
});
