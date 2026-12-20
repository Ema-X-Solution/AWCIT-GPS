import { chromium } from '@playwright/test';
const PORT = process.env.STUB_WEB_PORT ?? 3126;
const BASE = `http://127.0.0.1:${PORT}`;
const VEHICLES = [{ id: 'v-1', name: 'ALBASET 1002', plate: null, type: null, speedLimitKmh: 120, lat: 24.7, lon: 46.6, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: new Date().toISOString(), status: 'stopped', batteryPct: null, address: null, online: true }];
function day(from, to, stopSec, includeInvalid) {
  const start = Date.parse(from) + 8 * 60_000 + 39_000;
  const route = [];
  for (let i = 0; i < 60; i++) {
    const base = i < 20 ? 0 : Math.round(30 + 60 * Math.sin((i - 20) / 6) ** 2);
    route.push({ ts: start + i * 5 * 60_000, lat: 24.70 + i * 0.0008, lon: 46.60 + i * 0.0008, speedKmh: base, altitude: 600 + (i % 7), valid: i % 17 !== 0 });
  }
  return { vehicleId: 'v-1', vehicleName: 'ALBASET 1002', from, to, stopSec, includeInvalid,
    segments: [
      { index: 0, kind: 'start', startedAt: start, endedAt: start, start: { lat: 24.70, lon: 46.60 }, end: { lat: 24.70, lon: 46.60 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 1 },
      { index: 1, kind: 'driving', startedAt: start + 60_000, endedAt: start + 31 * 60_000, start: { lat: 24.70, lon: 46.60 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 8200, maxSpeedKmh: 148, movingSec: 1992, stoppedSec: 0, points: 30 },
      { index: 2, kind: 'parking', startedAt: start + 31 * 60_000, endedAt: start + 51 * 60_000, start: { lat: 24.75, lon: 46.65 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 1200, points: 20 },
      { index: 3, kind: 'end', startedAt: start + 51 * 60_000, endedAt: start + 51 * 60_000, start: { lat: 24.75, lon: 46.65 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 1 },
    ], route, totals: { distanceM: 8200, maxSpeedKmh: 148, movingSec: 1992, stoppedSec: 1200, points: 60, firstAt: start, lastAt: start + 51 * 60_000 } };
}
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ar' });
await context.addCookies([{ name: 'awcit_signed_in', value: '1', url: BASE }, { name: 'awcit_role', value: 'admin', url: BASE }]);
const page = await context.newPage();
await page.addInitScript(() => { localStorage.setItem('awcit.lang', 'ar'); localStorage.setItem('awcit.theme', 'dark'); });
await page.route('**/api/**', async (route) => {
  const url = new URL(route.request().url());
  const path = url.pathname.replace(/^\/api/, '');
  const json = (b) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
  if (path === '/vehicles') return json(VEHICLES);
  if (path === '/auth/me') return json({ id: 'u1', email: 'e2e@example.com', role: 'admin' });
  if (path === '/auth/ws-ticket') return json({ ticket: 'stub-ticket' });
  const hm = path.match(/^\/vehicles\/([^/]+)\/history$/);
  if (hm) { const q = url.searchParams; return json(day(q.get('from') ?? '', q.get('to') ?? '', Number(q.get('stopSec')), q.get('invalid') === '1')); }
  return json([]);
});
await page.routeWebSocket(/\/ws/, (ws) => { void ws; });
await page.goto(`${BASE}/history`);
await page.locator('[data-history-panel]').waitFor();
await page.locator('#history-device').selectOption('v-1');
await page.locator('[data-history-record]').first().waitFor();
await page.waitForTimeout(2600);
const rects = async (label) => {
  const r = await page.evaluate(() => {
    const g = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), st: e.scrollTop }; };
    return { panel: g('[data-history-panel]'), records: g('[data-history-records]'), card1: g('[data-history-record="1"]'), dock: g('[data-history-dock]'), chart: g('[data-history-chart]'), form: g('[data-history-form]'), controls: g('[data-history-controls]'), play: g('[data-history-play]') };
  });
  console.log(label, JSON.stringify(r));
};
await rects('loaded');
await page.screenshot({ path: '/downloads/history-dark-fix-loaded.png' });
const trunc = await page.evaluate(() => Array.from(document.querySelectorAll('[data-history-dock] .whitespace-nowrap')).map((e) => ({ t: e.textContent.trim(), clip: e.scrollWidth > e.clientWidth })));
console.log('trunc', JSON.stringify(trunc));
const playDir = await page.evaluate(() => { const s = document.querySelector('[data-history-play] span'); const cs = getComputedStyle(s); return { bwR: cs.borderRightWidth, bwL: cs.borderLeftWidth, w: cs.width, h: cs.height }; });
console.log('play', JSON.stringify(playDir));
await page.locator('[data-history-expander="1"]').click();
await page.waitForTimeout(400);
await rects('expanded');
await page.screenshot({ path: '/downloads/history-dark-fix-card.png' });
await page.locator('[data-history-expander="1"]').click();
await page.waitForTimeout(200);
await page.locator('[data-history-advanced]').click();
await page.waitForTimeout(300);
await rects('advanced');
const adv = await page.evaluate(() => { const b = document.querySelector('[data-history-advanced-body]'); const r = b.getBoundingClientRect(); const kids = Array.from(b.children).map((e) => { const q = e.getBoundingClientRect(); return { y: Math.round(q.y), h: Math.round(q.height) }; }); return { h: Math.round(r.height), y: Math.round(r.y), kids }; });
console.log('advancedBlock', JSON.stringify(adv));
await page.locator('[data-history-range]').click();
await page.waitForTimeout(500);
const pop = await page.evaluate(() => { const d = document.querySelector('[data-history-datepicker]'); const r = d.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y) }; });
console.log('popper', JSON.stringify(pop));
await page.screenshot({ path: '/downloads/history-dark-fix-picker.png' });
await browser.close();
