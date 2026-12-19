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
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar' });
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
    const json = (b) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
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
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const card = await page.locator('[data-history-record="2"]').innerText();
  const rangeBox = await page.locator('[data-history-record="2"] span[dir="ltr"]').first().boundingBox();
  console.log(theme, 'overflow', overflow, 'cardRangeBox', JSON.stringify(rangeBox), 'card', JSON.stringify(card.slice(0, 120)));
  await page.screenshot({ path: `${OUT}/history-390-${theme}.png` });
  await context.close();
}
await browser.close();
