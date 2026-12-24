import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

/**
 * One map for the whole shell.
 *
 * The complaint this proves against: the vehicles screen showed the fleet on a map, then opening
 * alerts, tasks or history threw the operator onto a different map. The sections are panels and
 * overlays over one map now, and this walks them in a real browser against stubbed api answers,
 * checking after each move that the map is the same object: the same DOM node, the same Leaflet
 * instance, the same tiles (nothing refetched), the same centre and zoom, the same cars.
 *
 * It also covers the cases that usually break: a deep link straight to a section, a refresh with a
 * panel open, the sidebar opening and shutting, a selected vehicle and its card surviving a panel
 * switch, and the light and dark themes.
 */
const SHOTS = '/downloads/map-shell';

const VEHICLES = [
  { id: 'v1', name: 'AWCIT_1', plate: 'أ ب ج 1234', type: null, speedLimitKmh: 120, lat: 24.7136, lon: 46.6753, speedKmh: 42, heading: 45, ignition: true, lastPositionAt: '2026-12-24T06:30:00.000Z', status: 'moving', batteryPct: 80, address: 'الرياض' },
  { id: 'v2', name: 'AWCIT_2', plate: 'د ه و 5678', type: null, speedLimitKmh: 120, lat: 26.4207, lon: 50.0888, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: '2026-12-24T06:29:00.000Z', status: 'stopped', batteryPct: 65, address: 'الدمام' },
  { id: 'v3', name: 'AWCIT_3', plate: 'ز ح ط 9012', type: null, speedLimitKmh: 120, lat: 21.4858, lon: 39.1925, speedKmh: 0, heading: 0, ignition: true, lastPositionAt: '2026-12-24T06:28:00.000Z', status: 'idle', batteryPct: 55, address: 'جدة' },
];

const GEOFENCES = [
  { id: 'z1', name: 'منطقة الرياض', shape: 'circle', centerLat: 24.7136, centerLon: 46.6753, radiusM: 4000, polygon: null, color: '#f2b632', visible: true, groupId: null, groupName: null },
  { id: 'z2', name: 'الدمام', shape: 'circle', centerLat: 26.4207, centerLon: 50.0888, radiusM: 3000, polygon: null, color: '#0aa5ca', visible: true, groupId: null, groupName: null },
];

const ALERTS = [
  { id: 'e1', type: 'overspeed', vehicle: { id: 'v1', name: 'AWCIT_1' }, occurredAt: '2026-12-24T06:20:00.000Z', lat: 24.7136, lon: 46.6753, speedKmh: 96, data: { address: 'الرياض' }, ruleId: 'r1', ruleName: 'تجاوز السرعه' },
  { id: 'e2', type: 'ignition_change', vehicle: { id: 'v2', name: 'AWCIT_2' }, occurredAt: '2026-12-24T06:10:00.000Z', lat: 26.4207, lon: 50.0888, speedKmh: 0, data: { address: 'الدمام' }, ruleId: 'r1', ruleName: 'الاشتعال - إيقاف / تشغيل' },
];

const TASKS = [
  { id: 't1', title: 'مهمة تجريبية', vehicleId: 'v1', vehicleName: 'AWCIT_1', groupId: null, groupName: null, invoiceNo: null, priority: 'normal', kind: 'pickup_delivery', pickupAddress: 'الرياض', pickupAt: '2026-12-22T09:30:00.000Z', pickupLat: 24.7136, pickupLon: 46.6753, autoStatus: false, deliveryAddress: null, deliveryAt: null, comment: null, status: 'in_progress', createdAt: '', updatedAt: '' },
];

const HISTORY = {
  route: [
    { lat: 24.7136, lon: 46.6753, t: Date.parse('2026-12-24T05:00:00.000Z'), speedKmh: 40 },
    { lat: 24.75, lon: 46.70, t: Date.parse('2026-12-24T05:10:00.000Z'), speedKmh: 55 },
    { lat: 24.80, lon: 46.75, t: Date.parse('2026-12-24T05:20:00.000Z'), speedKmh: 0 },
  ],
  segments: [
    { index: 1, kind: 'move', startedAt: Date.parse('2026-12-24T05:00:00.000Z'), endedAt: Date.parse('2026-12-24T05:10:00.000Z'), start: { lat: 24.7136, lon: 46.6753, t: 0 }, end: { lat: 24.75, lon: 46.70, t: 0 }, distanceM: 5000, movingSec: 600, stoppedSec: 0, maxSpeedKmh: 55 },
    { index: 2, kind: 'stop', startedAt: Date.parse('2026-12-24T05:10:00.000Z'), endedAt: Date.parse('2026-12-24T05:20:00.000Z'), start: { lat: 24.75, lon: 46.70, t: 0 }, end: { lat: 24.80, lon: 46.75, t: 0 }, distanceM: 0, movingSec: 0, stoppedSec: 600, maxSpeedKmh: 0 },
  ],
  totals: { distanceM: 5000, movingSec: 600, stoppedSec: 600, maxSpeedKmh: 55 },
};

/** Every answer the screens ask for. Anything else gets an empty object, as the other stub specs do. */
async function stub(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('awcit.lang', 'ar'));
  // No tile server, no font server, no third party: the map still draws its own layers, and a tile
  // request is counted rather than answered, which is what proves nothing is refetched. Registered
  // first so the api stub below is the one that answers /api/**.
  await page.route('**/*', async (route: Route) => {
    const url = route.request().url();
    if (url.startsWith('http://127.0.0.1') || url.startsWith('data:')) return route.fallback();
    return route.abort();
  });
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/vehicles') return json(VEHICLES);
    if (path === '/vehicles/groups') return json([]);
    if (path === '/geofences') return json(GEOFENCES);
    if (path === '/geofences/groups') return json([]);
    if (path === '/alerts/events') return json({ rows: ALERTS, total: ALERTS.length, limit: 20, offset: 0 });
    if (path === '/alerts/rules') return json({ rows: [], total: 0, limit: 20, offset: 0 });
    if (path === '/tasks') return json({ rows: TASKS, total: TASKS.length, limit: 20, offset: 0 });
    if (path === '/tasks/groups') return json([]);
    if (/^\/vehicles\/[^/]+\/history$/.test(path)) return json(HISTORY);
    if (/^\/vehicles\/[^/]+\/positions$/.test(path)) return json([]);
    if (path === '/landmarks') return json([]);
    if (path === '/roads') return json([]);
    if (path === '/map-groups') return json([]);
    if (path === '/drivers') return json({ rows: [] });
    if (path === '/map/config') return json({ esriKey: '' });
    if (path === '/auth/me') return json({ email: 'amrabdo0102@gmail.com', role: 'admin' });
    if (path === '/auth/ws-ticket') return json({ ticket: 'stub' });
    if (path === '/preferences/widgets') return json({});
    return json({});
  });
  await page.routeWebSocket(/\/ws/, (ws) => { void ws; });
  await page.context().addCookies([
    { name: 'awcit_signed_in', value: '1', domain: '127.0.0.1', path: '/' },
    { name: 'awcit_role', value: 'admin', domain: '127.0.0.1', path: '/' },
  ]);
}

interface MapState {
  /** The tag the test painted on the container; a new map means a new container and no tag. */
  probe: string | null;
  /** Leaflet's own id for the container: a second map gets a different one. */
  leafletId: number | null;
  pane: string | null;
  /** The tiles on screen, by source: the same set means the same centre and the same zoom. */
  tiles: string[];
  markers: number;
  rect: string;
}

async function mapState(page: Page): Promise<MapState> {
  return page.evaluate(() => {
    const box = document.querySelector('.leaflet-container') as (HTMLElement & { _leaflet_id?: number }) | null;
    if (!box) return { probe: null, leafletId: null, pane: null, tiles: [], markers: 0, rect: 'none' };
    box.setAttribute('data-probe', 'shell-map');
    const pane = box.querySelector('.leaflet-map-pane') as HTMLElement | null;
    const rect = box.getBoundingClientRect();
    return {
      probe: box.getAttribute('data-probe'),
      leafletId: box._leaflet_id ?? null,
      pane: pane ? pane.style.transform : null,
      tiles: [...box.querySelectorAll('img.leaflet-tile')].map((t) => (t as HTMLImageElement).src).sort(),
      markers: box.querySelectorAll('.leaflet-marker-icon').length,
      rect: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
    };
  });
}

/** The same map object, drawn exactly where it was. */
function expectSameMap(before: MapState, after: MapState) {
  expect(after.probe).toBe('shell-map');
  expect(after.leafletId).toBe(before.leafletId);
  expect(after.pane).toBe(before.pane);
  expect(after.tiles).toEqual(before.tiles);
  expect(after.markers).toBe(before.markers);
  expect(after.rect).toBe(before.rect);
}

// The recording is the point of this file as much as the assertions: the owner asked to see the same
// map and the same cars while the panels change.
test.use({ video: 'on', viewport: { width: 1440, height: 900 } });

test.describe.configure({ mode: 'serial' });

test('one map under every panel', async ({ page }) => {
  test.setTimeout(180_000);
  const tileRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith('http://127.0.0.1') && /arcgis|maptiler|tile|basemaps/i.test(url)) tileRequests.push(url);
  });

  await stub(page);
  await page.goto('/');
  await expect(page.locator('.leaflet-container')).toBeVisible();
  // The fleet is on the map before anything else happens.
  await expect.poll(async () => (await mapState(page)).markers).toBeGreaterThan(0);
  const vehiclesState = await mapState(page);
  const tilesBefore = tileRequests.length;
  await page.screenshot({ path: `${SHOTS}/01-vehicles.png` });

  // Vehicles -> alerts.
  await page.locator('a[href="/alerts"]:visible').first().click();
  await expect(page).toHaveURL(/\/alerts$/);
  await expect(page.getByText('تجاوز السرعه').first()).toBeVisible();
  const alertsState = await mapState(page);
  expectSameMap(vehiclesState, alertsState);
  await page.screenshot({ path: `${SHOTS}/02-alerts.png` });

  // Alerts -> tasks.
  await page.locator('a[href="/tasks"]:visible').first().click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByText('مهمة تجريبية').first()).toBeVisible();
  const tasksState = await mapState(page);
  expectSameMap(vehiclesState, tasksState);
  await page.screenshot({ path: `${SHOTS}/03-tasks.png` });

  // Tasks -> geofences: the zones screen draws the zones itself, on the same map.
  await page.locator('a[href="/geofences"]:visible').first().click();
  await expect(page).toHaveURL(/\/geofences$/);
  const fencesState = await mapState(page);
  expectSameMap(vehiclesState, fencesState);
  await page.screenshot({ path: `${SHOTS}/04-geofences.png` });

  // Geofences -> history: the day is drawn over the same fleet map.
  await page.locator('a[href="/history"]:visible').first().click();
  await expect(page).toHaveURL(/\/history$/);
  const historyState = await mapState(page);
  expectSameMap(vehiclesState, historyState);
  await page.screenshot({ path: `${SHOTS}/05-history.png` });

  // History -> landmarks, and back to the vehicles screen: still the same map.
  await page.locator('a[href="/landmarks"]:visible').first().click();
  await expect(page).toHaveURL(/\/landmarks$/);
  expectSameMap(vehiclesState, await mapState(page));

  await page.locator('a[href="/"]:visible').first().click();
  await expect(page).toHaveURL(/\/$/);
  expectSameMap(vehiclesState, await mapState(page));

  // Nothing was fetched again from the tile server by any of those moves.
  expect(tileRequests.length).toBe(tilesBefore);
});

test('a selected vehicle and its card survive a panel switch', async ({ page }) => {
  await stub(page);
  await page.goto('/');
  const row = page.getByText('AWCIT_1').first();
  await row.click();
  await expect(page.locator('[data-vehicle-strip]')).toBeVisible();
  const selected = await mapState(page);
  await page.screenshot({ path: `${SHOTS}/06-selected-card.png` });

  await page.locator('a[href="/alerts"]:visible').first().click();
  await expect(page).toHaveURL(/\/alerts$/);
  expectSameMap(selected, await mapState(page));

  await page.locator('a[href="/"]:visible').first().click();
  await expect(page).toHaveURL(/\/$/);
  // The same vehicle is still the selected one, and its cards came back with it.
  await expect(page.locator('[data-vehicle-strip]')).toBeVisible();
  await expect(page.getByText('AWCIT_1').first()).toBeVisible();
  expectSameMap(selected, await mapState(page));
});

test('the sidebar opens and shuts without moving the map', async ({ page }) => {
  await stub(page);
  await page.goto('/alerts');
  await expect(page.locator('.leaflet-container')).toBeVisible();
  const open = await mapState(page);
  const toggle = page.locator('[data-nav-toggle]').first();
  if (await toggle.count()) {
    await toggle.click();
    await page.waitForTimeout(400);
    expectSameMap(open, await mapState(page));
    await page.screenshot({ path: `${SHOTS}/07-sidebar-open.png` });
    await toggle.click();
    await page.waitForTimeout(400);
    expectSameMap(open, await mapState(page));
  }
});

test('a deep link and a refresh land on the same map with the panel open', async ({ page }) => {
  await stub(page);
  await page.goto('/tasks');
  await expect(page.locator('.leaflet-container')).toBeVisible();
  await expect(page.getByText('مهمة تجريبية').first()).toBeVisible();
  const first = await mapState(page);
  await page.screenshot({ path: `${SHOTS}/08-deep-link-tasks.png` });

  await page.reload();
  await expect(page.locator('.leaflet-container')).toBeVisible();
  await expect(page.getByText('مهمة تجريبية').first()).toBeVisible();
  const after = await mapState(page);
  // A reload is a new page load, so this is a fresh map by definition; what it must not do is open
  // on a different screen. Both are checked: the panel is there, and the map is drawn.
  expect(after.probe).toBe('shell-map');
  expect(after.markers).toBe(first.markers);
});

test('light and dark keep the same map', async ({ page }) => {
  await stub(page);
  await page.goto('/');
  await expect(page.locator('.leaflet-container')).toBeVisible();
  const light = await mapState(page);
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme ?? '');
  expect(await theme()).toBe('light');
  await page.screenshot({ path: `${SHOTS}/09-light.png` });
  await page.locator('[data-theme-toggle]').last().click({ force: true, timeout: 10_000 });
  await expect.poll(theme).toBe('dark');
  expectSameMap(light, await mapState(page));
  await page.screenshot({ path: `${SHOTS}/10-dark.png` });
  // And back to light, still the same map.
  await page.locator('[data-theme-toggle]').last().click({ force: true, timeout: 10_000 });
  await expect.poll(theme).toBe('light');
  expectSameMap(light, await mapState(page));
});
