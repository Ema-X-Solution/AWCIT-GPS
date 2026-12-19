import { chromium } from '@playwright/test';

const PORT = process.env.STUB_WEB_PORT ?? 3126;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = '/downloads';

const VEHICLES = [
  { id: 'v-1', name: 'ALBASET 1002', plate: null, type: null, speedLimitKmh: 120, lat: 24.7, lon: 46.6, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: new Date().toISOString(), status: 'stopped', batteryPct: null, address: null, online: true },
];

function day(from, to, stopSec, includeInvalid) {
  const start = Date.parse(from) + 31 * 60_000; // so the parking record runs 00:31 -> 00:51
  const route = [];
  for (let i = 0; i < 60; i++) {
    route.push({
      ts: start + i * 60_000,
      lat: 24.70 + i * 0.0008,
      lon: 46.60 + i * 0.0008,
      speedKmh: Math.round(45 + 30 * Math.sin(i / 9) + 8 * Math.sin(i / 2.3)),
      altitude: 600 + (i % 7),
      valid: i % 17 !== 0,
    });
  }
  return {
    vehicleId: 'v-1', vehicleName: 'ALBASET 1002', from, to, stopSec, includeInvalid,
    segments: [
      { index: 0, kind: 'start', startedAt: start, endedAt: start, start: { lat: 24.70, lon: 46.60 }, end: { lat: 24.70, lon: 46.60 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 1 },
      { index: 1, kind: 'driving', startedAt: start + 60_000, endedAt: start + 31 * 60_000, start: { lat: 24.70, lon: 46.60 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 8200, maxSpeedKmh: 92, movingSec: 1800, stoppedSec: 0, points: 30 },
      { index: 2, kind: 'parking', startedAt: start + 31 * 60_000, endedAt: start + 51 * 60_000, start: { lat: 24.75, lon: 46.65 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 1200, points: 20 },
      { index: 3, kind: 'end', startedAt: start + 51 * 60_000, endedAt: start + 51 * 60_000, start: { lat: 24.75, lon: 46.65 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 1 },
    ],
    route,
    totals: { distanceM: 8200, maxSpeedKmh: 92, movingSec: 1800, stoppedSec: 1200, points: 60, firstAt: start, lastAt: start + 51 * 60_000 },
  };
}

const browser = await chromium.launch({ channel: 'chrome' });

for (const theme of ['light', 'dark']) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ar' });
  await context.addCookies([
    { name: 'awcit_signed_in', value: '1', url: BASE },
    { name: 'awcit_role', value: 'admin', url: BASE },
  ]);
  const page = await context.newPage();
  await page.addInitScript((t) => {
    localStorage.setItem('awcit.lang', 'ar');
    localStorage.setItem('awcit.theme', t);
  }, theme);
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/vehicles') return json(VEHICLES);
    if (path === '/auth/me') return json({ id: 'u1', email: 'e2e@example.com', role: 'admin' });
    if (path === '/auth/ws-ticket') return json({ ticket: 'stub-ticket' });
    const h = path.match(/^\/vehicles\/([^/]+)\/history$/);
    if (h) {
      const q = url.searchParams;
      return json(day(q.get('from') ?? '', q.get('to') ?? '', Number(q.get('stopSec')), q.get('invalid') === '1'));
    }
    return json([]);
  });
  await page.routeWebSocket(/\/ws/, (ws) => { void ws; });

  await page.goto(`${BASE}/history`);
  await page.locator('[data-history-panel]').waitFor();
  await page.waitForTimeout(800);

  // 1. advanced section open
  await page.locator('[data-history-advanced]').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/history-advanced-${theme}.png` });
  await page.locator('[data-history-advanced]').click();

  // load the day
  await page.locator('#history-device').selectOption('v-1');
  await page.locator('[data-history-record]').first().waitFor();
  await page.waitForTimeout(2500); // let the tiles settle

  // 2. presets popover and the two time fields
  await page.locator('[data-history-range]').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/history-presets-${theme}.png` });
  await page.locator('[data-history-panel] h2').click();
  await page.waitForTimeout(300);

  // 3. the records list with the summary above it
  await page.screenshot({ path: `${OUT}/history-records-${theme}.png` });

  // 4. the popup of the parking record
  await page.locator('[data-history-record="2"]').click({ force: true });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/history-popup-${theme}.png` });

  // 5. the data table, scrolled to its pager
  await page.locator('[data-history-table-toggle]').click();
  await page.waitForTimeout(400);
  await page.locator('[data-history-table]').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/history-table-${theme}.png` });
  await page.locator('[data-history-table-toggle]').click();
  await page.waitForTimeout(300);

  // 6. the delete confirmation
  await page.locator('[data-history-delete]').click();
  await page.locator('[data-history-confirm]').waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/history-delete-${theme}.png` });

  await context.close();
  console.log(theme, 'done');
}


// The records list needs a taller window: at 720 the dock covers the cards under the first one.
for (const theme of ['light', 'dark']) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1100 }, locale: 'ar' });
  await context.addCookies([
    { name: 'awcit_signed_in', value: '1', url: BASE },
    { name: 'awcit_role', value: 'admin', url: BASE },
  ]);
  const page = await context.newPage();
  await page.addInitScript((t) => {
    localStorage.setItem('awcit.lang', 'ar');
    localStorage.setItem('awcit.theme', t);
  }, theme);
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/vehicles') return json(VEHICLES);
    if (path === '/auth/me') return json({ id: 'u1', email: 'e2e@example.com', role: 'admin' });
    if (path === '/auth/ws-ticket') return json({ ticket: 'stub-ticket' });
    const h = path.match(/^\/vehicles\/([^/]+)\/history$/);
    if (h) {
      const q = url.searchParams;
      return json(day(q.get('from') ?? '', q.get('to') ?? '', Number(q.get('stopSec')), q.get('invalid') === '1'));
    }
    return json([]);
  });
  await page.routeWebSocket(/\/ws/, (ws) => { void ws; });
  await page.goto(`${BASE}/history`);
  await page.locator('[data-history-panel]').waitFor();
  await page.locator('#history-device').selectOption('v-1');
  await page.locator('[data-history-record]').first().waitFor();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${OUT}/history-records-${theme}.png` });
  await context.close();
  console.log(theme, 'records tall done');
}

await browser.close();
