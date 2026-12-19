import { chromium } from '@playwright/test';
const BASE = 'http://127.0.0.1:3124';
const VEHICLES = [{ id: 'v-1', name: 'ALBASET 1002', plate: null, type: null, speedLimitKmh: 120, lat: 24.7, lon: 46.6, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: new Date().toISOString(), status: 'stopped', batteryPct: null, address: null, online: true }];
function day(vehicleId, from, to) {
  const s = Date.parse(from);
  const seg = (index, kind, a, b, extra) => ({ index, kind, startedAt: a, endedAt: b, start: { lat: 24.70 + index * 0.01, lon: 46.60 + index * 0.01 }, end: { lat: 24.705 + index * 0.01, lon: 46.605 + index * 0.01 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 10, ...extra });
  const route = [];
  for (let i = 0; i <= 40; i++) route.push({ ts: s + i * 60_000, lat: 24.70 + i * 0.001, lon: 46.60 + i * 0.0008, speedKmh: i % 5 === 0 ? 0 : 55, valid: true });
  return { vehicleId, vehicleName: 'ALBASET 1002', from, to, stopSec: 180, includeInvalid: true,
    segments: [seg(0,'start',s,s), seg(1,'driving',s+60000,s+1860000,{distanceM:8200,maxSpeedKmh:92,movingSec:1800}), seg(2,'parking',s+1860000,s+3060000,{stoppedSec:1200}), seg(3,'end',s+3060000,s+3060000)],
    route, totals: { distanceM: 8200, maxSpeedKmh: 92, movingSec: 1800, stoppedSec: 1200, points: 41, firstAt: s, lastAt: s+2400000 } };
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
await page.waitForSelector('[data-history-record]');
await page.waitForTimeout(1500);
await page.locator('[data-history-record="2"]').click();
await page.waitForTimeout(1200);
await page.screenshot({ path: '/downloads/history-map-1280.png' });
await browser.close();
