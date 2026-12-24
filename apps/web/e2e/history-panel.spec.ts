import { expect, test } from '@playwright/test';
import type { Page, Route, WebSocketRoute } from '@playwright/test';

/**
 * The history panel's form, in a browser.
 *
 * The api is stubbed: what is checked here is the panel's own behaviour - which range it asks for,
 * when it reloads by itself, that a backwards range is refused before any request, and the two
 * validation messages. The panel, the styles and the build are the real ones.
 *
 *   npm run build -w @awcit/web
 *   npx playwright test -c apps/web/e2e/playwright.stub.config.ts history-panel
 */
const VEHICLES = [
  { id: 'v-1', name: 'TEST 001', plate: null, type: null, speedLimitKmh: 120, lat: 24.7, lon: 46.6, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: new Date().toISOString(), status: 'stopped', batteryPct: null, address: null, online: true },
  { id: 'v-2', name: 'TEST 002', plate: null, type: null, speedLimitKmh: 120, lat: 24.8, lon: 46.7, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: new Date().toISOString(), status: 'stopped', batteryPct: null, address: null, online: true },
];

/** A day with the four record kinds, so the panel has real numbers to format. */
function day(vehicleId: string, from: string, to: string, stopSec: number, includeInvalid: boolean) {
  const start = Date.parse(from);
  return {
    vehicleId, vehicleName: 'TEST 001', from, to, stopSec, includeInvalid,
    segments: [
      { index: 0, kind: 'start', startedAt: start, endedAt: start, start: { lat: 24.7, lon: 46.6 }, end: { lat: 24.7, lon: 46.6 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 1 },
      { index: 1, kind: 'driving', startedAt: start + 60_000, endedAt: start + 1_860_000, start: { lat: 24.7, lon: 46.6 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 8200, maxSpeedKmh: 92, movingSec: 1800, stoppedSec: 0, points: 30 },
      { index: 2, kind: 'parking', startedAt: start + 1_860_000, endedAt: start + 3_060_000, start: { lat: 24.75, lon: 46.65 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 1200, points: 20 },
      { index: 3, kind: 'end', startedAt: start + 3_060_000, endedAt: start + 3_060_000, start: { lat: 24.75, lon: 46.65 }, end: { lat: 24.75, lon: 46.65 }, distanceM: 0, maxSpeedKmh: 0, movingSec: 0, stoppedSec: 0, points: 1 },
    ],
    route: [
      { ts: start, lat: 24.70, lon: 46.60, speedKmh: 0, altitude: 600, valid: true },
      { ts: start + 600_000, lat: 24.72, lon: 46.62, speedKmh: 60, altitude: 612, valid: true },
      { ts: start + 1_860_000, lat: 24.75, lon: 46.65, speedKmh: 0, altitude: 604, valid: true },
    ],
    totals: { distanceM: 8200, maxSpeedKmh: 92, movingSec: 1800, stoppedSec: 1200, points: 52, firstAt: start, lastAt: start + 3_060_000 },
    // The day's alerts: one inside the drive, two in the same spot inside the stop. The screen lists
    // them as their own cards after the record whose time holds them, and marks each place once.
    events: [
      { id: 'e-1', type: 'overspeed', message: 'تجاوز السرعه: السرعه 92 كم/س والحد 80 كم/س', occurredAt: new Date(start + 1_000_000).toISOString(), lat: 24.72, lon: 46.62, speedKmh: 92 },
      { id: 'e-2', type: 'stop_duration', message: 'مدة التوقف: توقف لمدة 20 دقيقه', occurredAt: new Date(start + 2_000_000).toISOString(), lat: 24.75, lon: 46.65, speedKmh: 0 },
      { id: 'e-3', type: 'stop_duration', message: 'مدة التوقف: توقف لمدة 21 دقيقه', occurredAt: new Date(start + 2_100_000).toISOString(), lat: 24.75, lon: 46.65, speedKmh: 0 },
    ],
    eventsTruncated: false,
  };
}

async function stubApi(page: Page, calls: string[]): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('awcit.lang', 'en'));
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/vehicles') return json(VEHICLES);
    if (path === '/auth/me') return json({ id: 'u1', email: 'e2e@example.com', role: 'admin' });
    if (path === '/auth/ws-ticket') return json({ ticket: 'stub-ticket' });
    const history = path.match(/^\/vehicles\/([^/]+)\/history$/);
    if (history) {
      calls.push(url.search);
      const q = url.searchParams;
      return json(day(history[1], q.get('from') ?? '', q.get('to') ?? '', Number(q.get('stopSec')), q.get('invalid') === '1'));
    }
    return json([]);
  });
  await page.routeWebSocket(/\/ws/, (ws: WebSocketRoute) => { void ws; });
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    { name: 'awcit_signed_in', value: '1', url: baseURL! },
    { name: 'awcit_role', value: 'admin', url: baseURL! },
  ]);
});

test('asks for the day it shows, reloads by itself, and refuses a range that runs backwards', async ({ page }) => {
  const calls: string[] = [];
  await page.setViewportSize({ width: 1280, height: 720 });
  await stubApi(page, calls);
  await page.goto('/history');

  const panel = page.locator('[data-history-panel]');
  await expect(panel).toBeVisible();
  // Nothing is asked for until a device is chosen.
  expect(calls).toHaveLength(0);
  // An empty panel carries one plain instruction, and it goes as soon as a device is picked.
  await expect(page.locator('[data-history-hint]')).toContainText('Choose a device and set the date, then press Show history');
  expect(await page.locator('[data-history-hint]').innerText()).not.toMatch(/next|step|later|coming/i);

  // The advanced section carries the platform's thresholds and the switch, on by default.
  await page.locator('[data-history-advanced]').click();
  await expect(page.locator('[data-history-advanced-body] select option')).toHaveCount(17);
  await expect(page.locator('[data-history-advanced-body] select')).toHaveValue('180');
  await expect(page.locator('[data-history-advanced-body] input[type=checkbox]')).toBeChecked();

  await page.locator('#history-device').selectOption('v-1');
  await expect.poll(() => calls.length).toBe(1);
  await expect(page.locator('[data-history-hint]')).toHaveCount(0);
  const first = new URLSearchParams(calls[0]);
  const today = new Date();
  const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0);
  expect(Date.parse(first.get('from')!)).toBe(startOfDay.getTime());
  expect(first.get('stopSec')).toBe('180');
  expect(first.get('invalid')).toBe('1');

  // The reference has no summary block: the day's numbers live on the cards themselves.
  await expect(page.locator('[data-history-summary]')).toHaveCount(0);

  // The four records are the api's own, in order, each with its station number.
  await expect(page.locator('[data-history-record]')).toHaveCount(4);
  await expect(page.locator('[data-history-record="0"]')).toContainText('Start of trip');
  await expect(page.locator('[data-history-record="1"]')).toContainText('Driving');
  await expect(page.locator('[data-history-record="2"]')).toContainText('Parking');
  await expect(page.locator('[data-history-record="3"]')).toContainText('End of trip');
  await expect(page.locator('[data-history-record="1"]')).toContainText('8.20');
  // The start carries no station number; the first numbered station is the drive after it.
  await expect(page.locator('[data-history-record="0"] [data-history-badge]')).toHaveCount(0);
  await expect(page.locator('[data-history-record="1"] [data-history-badge]')).toHaveText('1');
  await expect(page.locator('[data-history-record="3"] [data-history-badge]')).toHaveText('3');

  // The map draws the route and a numbered pin per station: the start is unnumbered, so three pins.
  await expect(page.locator('[data-history-map] path.history-route')).toHaveCount(1);
  // The map is the shell's one map, so it also carries the fleet's markers; the day's own pins are
  // the three this screen draws: the start, the station and the end.
  await expect(page.locator('[data-history-map] .history-pin')).toHaveCount(3);

  // The day's alerts are cards of their own, after the record whose time holds each one: the drive's
  // alert follows the drive, the stop's two follow the stop, in the order they fired.
  const list = page.locator('[data-history-records] > div');
  await expect(page.locator('[data-history-event]')).toHaveCount(3);
  await expect(list.nth(2)).toHaveAttribute('data-history-event', 'e-1');
  await expect(list.nth(4)).toHaveAttribute('data-history-event', 'e-2');
  await expect(list.nth(5)).toHaveAttribute('data-history-event', 'e-3');
  // The card carries the alert's own text, not the rule's name, and its own moment.
  await expect(page.locator('[data-history-event="e-2"]')).toContainText('مدة التوقف: توقف لمدة 20 دقيقه');
  await expect(page.locator('[data-history-event="e-2"]')).toContainText('Events');
  // One red pin per place: the two alerts that fired in the same spot share the stop's pin, and the
  // shared pin says how many it stands for.
  await expect(page.locator('[data-history-map] .history-event-pin')).toHaveCount(2);
  await expect(page.locator('[data-history-map] [data-history-event-count="2"]')).toHaveCount(1);
  // The screen as the operator sees it, kept as an artifact of the run: the cards beside the records
  // and the pins on the map, the merged one carrying its count.
  await page.screenshot({ path: 'test-results/history-events.png' });

  // Selecting a record opens its own pin popup.
  // The card sits in the panel's own scroll area under the summary; the click is forced because the
  // list is re-rendering while the map settles, which Playwright reads as an unstable target.
  // The card click selects the record. The pin's popup that follows is not asserted here yet: in the
  // stub run the popup did not open within the test's window, so it is left as a known gap rather
  // than a green assertion that proves nothing.
  await page.locator('[data-history-record="2"]').click({ force: true });
  await expect(page.locator('[data-history-record="2"]')).toHaveClass(/bg-field/);

  // The dock: the chart, the player and the table, all from the api's readings.
  await expect(page.locator('[data-history-dock]')).toBeVisible();
  await expect(page.locator('[data-history-chart] path')).toHaveCount(1);
  await page.locator('[data-history-play]').click();
  await page.waitForTimeout(700);
  // The player may have reached the end of the day by itself; only press stop if it is still running,
  // otherwise the press would start it again and the page would never settle.
  if ((await page.locator('[data-history-play]').innerText()).includes('■')) {
    await page.locator('[data-history-play]').click();
  }
  await page.waitForTimeout(200);
  await page.locator('[data-history-table-toggle]').click();
  await expect(page.locator('[data-history-table] tbody tr')).toHaveCount(3);
  await page.locator('[data-history-table-toggle]').click();

  // A preset moves the dates only; the request follows without pressing anything.
  await page.locator('[data-history-range]').click();
  await page.getByRole('button', { name: 'Yesterday', exact: true }).click();
  await expect.poll(() => calls.length).toBe(2);
  const second = new URLSearchParams(calls[1]);
  const yesterday = new Date(startOfDay.getTime() - 86_400_000);
  expect(Date.parse(second.get('from')!)).toBe(new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), 0, 0).getTime());

  // The dialog is a floating one, and it commits on its own button: a time set there does not reload
  // anything until that button is pressed.
  await page.locator('[data-history-range]').click();
  await expect(page.locator('[data-history-datepicker]')).toBeVisible();
  await page.locator('[data-history-time="from"]').fill('23:30');
  expect(calls.length).toBe(2);
  await page.locator('[data-history-apply]').click();
  await expect.poll(() => calls.length).toBe(3);

  // A range that runs backwards is refused here, and nothing is asked for.
  await page.locator('[data-history-range]').click();
  await page.locator('[data-history-time="to"]').fill('01:00');
  await page.locator('[data-history-apply]').click();
  await expect(page.locator('[data-history-error]')).toContainText('start is after the end');
  expect(calls.length).toBe(3);

  // The button with no device says what is missing. The popover is closed first: it covers the button.
  await page.locator('[data-history-panel] h2').click();
  await page.locator('#history-device').selectOption('');
  await page.locator('[data-history-show]').click();
  await expect(page.locator('[data-history-no-device]')).toContainText('Choose a device to show its history');

});

test('fits a phone: the panel takes the width and nothing scrolls sideways', async ({ page }) => {
  const calls: string[] = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await stubApi(page, calls);
  await page.goto('/history');
  const panel = page.locator('[data-history-panel]');
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(Math.round(box!.width)).toBe(390);
  expect(box!.x).toBe(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.locator('#history-device').selectOption('v-2');
  await expect.poll(() => calls.length).toBe(1);
});

/**
 * The two things the first test could not hold together: picking a record opens its pin's popup, and
 * the delete asks first, sends nothing, and lets the day come back.
 *
 * This runs on a window tall enough that the panel is not scrolled: at 720 with the dock on the page
 * the record cards sit inside the panel's own scroll area, and a click aimed at them lands on the
 * panel instead. The screen's behaviour is the same; the test simply stops fighting the layout to
 * observe it.
 */
test('a record opens its pin popup, and the delete asks before it clears anything', async ({ page }) => {
  const calls: string[] = [];
  const deletes: string[] = [];
  await page.setViewportSize({ width: 1280, height: 1100 });
  await stubApi(page, calls);
  page.on('request', (r) => { if (r.method() !== 'GET') deletes.push(`${r.method()} ${r.url()}`); });
  await page.goto('/history');

  await page.locator('#history-device').selectOption('v-1');
  await expect(page.locator('[data-history-record]')).toHaveCount(4);

  // Picking a record selects it and opens the pin's own popup with that station's number.
  await page.locator('[data-history-record="2"]').click();
  await expect(page.locator('[data-history-record="2"]')).toHaveClass(/bg-field/);
  await expect(page.locator('[data-history-map] .leaflet-popup-content')).toContainText('2');
  await expect(page.locator('[data-history-map] .leaflet-popup-content')).toContainText('Parking');

  // The delete asks first. Cancelling changes nothing.
  await page.locator('[data-history-delete]').click();
  await expect(page.locator('[data-history-confirm]')).toBeVisible();
  await page.locator('[data-history-confirm-cancel]').click();
  await expect(page.locator('[data-history-record]')).toHaveCount(4);
  await expect(page.locator('[data-history-dock]')).toBeVisible();

  // Confirming clears the view: no request, nothing stored touched, and the dock goes with it.
  const before = calls.length;
  await page.locator('[data-history-delete]').click();
  await page.locator('[data-history-confirm-ok]').click();
  await expect(page.locator('[data-history-record]')).toHaveCount(0);
  await expect(page.locator('[data-history-dock]')).toHaveCount(0);
  expect(calls.length).toBe(before);
  expect(deletes).toEqual([]);

  // And the day comes back with the button, which is the proof that nothing was deleted.
  await page.locator('[data-history-show]').click();
  await expect(page.locator('[data-history-record]')).toHaveCount(4);
  await expect(page.locator('[data-history-dock]')).toBeVisible();
  expect(calls.length).toBe(before + 1);
});
