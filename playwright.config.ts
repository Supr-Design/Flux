import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './apps/demo/tests',
  fullyParallel: true,
  retries: 0,
  workers: 1,
  reporter: 'html',
  use: {
    baseURL: process.env.FLUX_DEMO_URL || 'http://localhost:5173',
    launchOptions: { executablePath: process.env.FLUX_CHROMIUM },
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: process.env.FLUX_DEMO_URL ? undefined : {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
  },
});
