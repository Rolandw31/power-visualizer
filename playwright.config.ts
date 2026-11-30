import { defineConfig, devices } from '@playwright/test';

/**
 * UI smoke tests (e2e/*.e2e.ts). Locally they drive the installed Microsoft Edge, so
 * no browser download is needed; CI installs Playwright's Chromium instead.
 */
const PORT = 5173; // the normal dev server: reused when already running (Vite allows one per project)
const CI = !!process.env.CI;

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['github'], ['list']] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    channel: CI ? undefined : 'msedge',
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !CI,
    timeout: 60_000,
  },
});
