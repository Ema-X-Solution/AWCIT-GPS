import { chromium } from '@playwright/test';
const BASE = 'http://127.0.0.1:3126';
const VEHICLES = [{ id: 'v-1', name: 'ALBASET 1002', plate: null, type: null, speedLimitKmh: 120, lat: 24.7, lon: 46.6, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: new Date().toISOString(), status: 'stopped', batteryPct: null, address: null, online: true }];
function day(vehicleId, from, to) {
  const s = Date.parse(from);
  const seg = (index, kind, a, b, extra) => ({ index, kind, startedAt: a, endedAt: b, start: { lat: 24.70 + index * 0.012, lon: 46.60 + index * 0.010 }, end: { lat: 24.706 + index * 0.012, lon: 46.606 + index * 0.010 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 10, ...extra });
  const route = [];
  for (let i = 0; i <= 60; i++) route.push({ ts: s + i * 60_000, lat: 24.70 + i * 0.0009, lon: 46.60 + i * 0.0007, speedKmh: Math.round(40 + 35 * Math.sin(i / 6)), altitude: Math.round(600 + 25 * Math.cos(i / 8)), valid: true });
  return { vehicleId, vehicleName: 'ALBASET 1002', from, to, stopSec: 180, includeInvalid: true,
    segments: [seg(0,'start',s,s), seg(1,'driving',s+60000,s+1860000,{distanceM:8200,maxSpeedKmh:92,movingSec:1800}), seg(2,'parking',s+1860000,s+3060000,{stoppedSec:1200}), seg(3,'end',s+3060000,s+3060000)],
    route, totals: { distanceM: 8200, maxSpeedKmh: 92, movingSec: 1800, stoppedSec: 1200, points: 61, firstAt: s, lastAt: s+3600000 } };
}
const browser = await chromium.launch({ channel: 'chrome' });
for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addCookies([{ name: 'awcit_signed_in', value: '1', url: BASE }, { name: 'awcit_role', value: 'admin', url: BASE }]);
  const page = await ctx.newPage();
  await page.addInitScript((t) => { localStorage.setItem('awcit.lang', 'ar'); localStorage.setItem('awcit.theme', t); }, theme);
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (b) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (path === '/vehicles') return json(VEHICLES);
    if (path === '/auth/me') return json({ id: 'u1', email: 'amrabdo0102@gmail.com', role: 'admin' });
    if (path === '/auth/ws-ticket') return json({ ticket: 'stub-ticket' });
    const hm = path.match(/^\/vehicles\/([^/]+)\/history$/);
    if (hm) return json(day(hm[1], url.searchParams.get('from'), url.searchParams.get('to')));
    return json([]);
  });
  await page.routeWebSocket(/\/ws/, (ws) => { void ws; });
  await page.goto(BASE + '/history');
  await page.waitForSelector('[data-history-panel]');
  await page.selectOption('#history-device', 'v-1');
  await page.waitForSelector('[data-history-record]');
  await page.waitForTimeout(1000);

  // 1. advanced open
  await page.locator('[data-history-advanced]').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `/downloads/history-advanced-${theme}.png` });
  await page.locator('[data-history-advanced]').click();

  // 4a. presets + time fields
  await page.locator('[data-history-range]').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `/downloads/history-presets-${theme}.png` });
  await page.locator('[data-history-panel] h2').click();

  // 3. data table
  await page.locator('[data-history-table-toggle]').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `/downloads/history-table-${theme}.png` });
  await page.locator('[data-history-table-toggle]').click();

  // 4b. records list with the summary
  await page.screenshot({ path: `/downloads/history-records-${theme}.png` });

  // 2. delete confirmation
  await page.locator('[data-history-delete]').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `/downloads/history-delete-${theme}.png` });
  await page.locator('[data-history-confirm-cancel]').click();

  // 5. popup after the bidi fix
  await page.locator('[data-history-record="2"]').click({ force: true });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `/downloads/history-popup-${theme}.png` });
  await ctx.close();
}
await browser.close();
