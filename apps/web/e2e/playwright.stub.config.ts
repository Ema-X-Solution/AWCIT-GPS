import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * The activation screen in a real browser, with the api's answers stubbed.
 *
 * The other Playwright config drives the whole stack against a real database, which is the right way
 * to prove a deployment. This one exists for the screen itself: the catalog is 2 192 rows and the
 * interesting cases (a model published under two protocols, a model with no protocol, a protocol that
 * is catalogued only) are rare rows inside it, so they are answered here instead of being fished out
 * of a live catalog. Everything drawn is the real component, the real styles and the real build.
 *
 *   npm run build -w @awcit/web
 *   npx playwright test -c apps/web/e2e/playwright.stub.config.ts
 */
const WEB_PORT = Number(process.env.STUB_WEB_PORT ?? 3120);

export default defineConfig({
  testDir: '.',
  testMatch: /(activation-(screen|mobile)|device-states|history-panel|tasks-(screens|mobile)|summary|map-shell|tab-strip)\.spec\.ts/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      testMatch: /(activation-screen|device-states|history-panel|tasks-screens|summary|map-shell|tab-strip)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], channel: process.env.PW_CHANNEL ?? 'chrome' },
    },
    {
      name: 'mobile-tasks',
      testMatch: /tasks-mobile\.spec\.ts/,
      use: { ...devices['Pixel 7'], channel: process.env.PW_CHANNEL ?? 'chrome' },
    },
    {
      // The screen has to work in an installer's hand, not only on a desk: the catalog list, the
      // search box and the two-step form are all checked at phone width.
      name: 'mobile',
      testMatch: /activation-mobile\.spec\.ts/,
      use: { ...devices['Pixel 7'], channel: process.env.PW_CHANNEL ?? 'chrome' },
    },
  ],
  webServer: [
    {
      command: `npx next start -p ${WEB_PORT}`,
      cwd: path.resolve(__dirname, '..'),
      url: `http://127.0.0.1:${WEB_PORT}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      // No api is reachable: every /api call in these tests is answered by the browser-level stub.
      env: { API_URL: 'http://127.0.0.1:9' },
    },
  ],
});
