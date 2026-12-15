import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * The registration form, driven in a real browser against the real api and the real database.
 *
 * Both servers are started here so the run is one command: the api on its own port and `next start`
 * in front of it, which is the same pair a deployment runs. `PW_CHANNEL=chromium` switches to
 * Playwright's bundled Chromium; locally it uses the installed Google Chrome, which needs no
 * download.
 */
const API_PORT = Number(process.env.E2E_API_PORT ?? 4000);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3110);
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://awcit:awcit@127.0.0.1:5435/awcit_test';
const JWT_SECRET = 'e2e-secret-e2e-secret';

export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: './global-setup.ts',
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: process.env.PW_CHANNEL ?? 'chrome' },
    },
  ],
  webServer: [
    {
      command: 'node dist/main.js',
      cwd: path.resolve(__dirname, '../../api'),
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        API_PORT: String(API_PORT),
        DATABASE_URL,
        JWT_SECRET,
        // Nothing in this test speaks to Traccar, and the two jobs that would must stay off.
        REPLAY_ENABLED: '0',
        LINKING_ENABLED: '0',
        // The dashboard reaches the api through its own /api rewrite, so the api sees its own host
        // while the browser says this one. Naming it is what a deployment behind such a proxy does.
        API_ALLOWED_ORIGINS: `http://127.0.0.1:${WEB_PORT}`,
      },
    },
    {
      command: `npx next start -p ${WEB_PORT}`,
      cwd: path.resolve(__dirname, '..'),
      url: `http://127.0.0.1:${WEB_PORT}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { API_URL: `http://127.0.0.1:${API_PORT}` },
    },
  ],
});
