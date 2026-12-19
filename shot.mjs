import { chromium } from '@playwright/test';
const BASE = 'http://127.0.0.1:3121';
const VEHICLES = [
  { id: 'v-1', name: 'ALBASET 1002', plate: null, type: null, speedLimitKmh: 120, lat: 24.7, lon: 46.6, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: new Date().toISOString(), status: 'stopped', batteryPct: null, address: null, online: true },
  { id: 'v-2', name: 'AWCIT_1', plate: null, type: null, speedLimitKmh: 120, lat: 24.8, lon: 46.7, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: new Date().toISOString(), status: 'stopped', batteryPct: null, address: null, online: true },
];
function day(vehicleId, from, to) {
  const s = Date.parse(from);
  const seg = (index, kind, a, b, extra) => ({ index, kind, startedAt: a, endedAt: b, start: { lat: 24.7, lon: 46.6 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 10, ...extra });
  return { vehicleId, vehicleName: 'ALBASET 1002', from, to, stopSec: 180, includeInvalid: true,
    segments: [seg(0,'start',s,s), seg(1,'driving',s+60000,s+1860000,{distanceM:8200,maxSpeedKmh:92,movingSec:1800}), seg(2,'parking',s+1860000,s+3060000,{stoppedSec:1200}), seg(3,'end',s+3060000,s+3060000)],
    route: [], totals: { distanceM: 8200, maxSpeedKmh: 92, movingSec: 1800, stoppedSec: 1200, points: 52, firstAt: s, lastAt: s+3060000 } };
}
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addCookies([{ name: 'awcit_signed_in', value: '1', url: BASE }, { name: 'awcit_role', value: 'admin', url: BASE }]);
const page = await ctx.newPage();
await page.addInitScript(() => localStorage.setItem('awcit.lang', 'ar'));
await page.route('**/api/**', async (route) => {
  const url = new URL(route.request().url());
  const path = url.pathname.replace(/^\/api/, '');
  const json = (b) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
  if (path === '/vehicles') return json(VEHICLES);
  if (path === '/auth/me') return json({ id: 'u1', email: 'e2e@example.com', role: 'admin' });
  if (path === '/auth/ws-ticket') return json({ ticket: 'stub-ticket' });
  const h = path.match(/^\/vehicles\/([^/]+)\/history$/);
  if (h) return json(day(h[1], url.searchParams.get('from'), url.searchParams.get('to')));
  return json([]);
});
await page.routeWebSocket(/\/ws/, (ws) => { void ws; });
await page.goto(BASE + '/history');
await page.waitForSelector('[data-history-panel]');
await page.selectOption('#history-device', 'v-1');
await page.waitForSelector('[data-history-summary]');
await page.click('[data-history-advanced]');
await page.click('[data-history-range]');
await page.waitForTimeout(600);
await page.screenshot({ path: '/downloads/history-panel-1280.png' });
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(600);
await page.screenshot({ path: '/downloads/history-panel-390.png' });
await browser.close();
