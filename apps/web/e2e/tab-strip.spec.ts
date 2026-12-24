import { expect, test } from '@playwright/test';
import type { Page, Route, WebSocketRoute } from '@playwright/test';

/**
 * The tab strip, drawn by the two dialogs that have one.
 *
 * The owner's complaint was that the alert form's tabs were a row of underlined words while the
 * vehicle form's were the platform's bordered cells. Both now draw the one shared strip, and this
 * spec proves it from the browser's own numbers: the same display, the same row of cells, the same
 * borders, the same chosen-cell fill and underline, in light, in dark and at phone width.
 */
const SHOTS = '/downloads/tab-strip-shots';

const VEHICLES = [
  {
    id: 'v1', name: 'ALBASET 1002 س ح', plate: 'ا ب ج 1234', type: null, speedLimitKmh: 120,
    lat: 24.7136, lon: 46.6753, speedKmh: 42, heading: 90, ignition: true,
    lastPositionAt: new Date().toISOString(), status: 'moving', batteryPct: 84, address: 'الرياض',
  },
];

const TABLE = { rows: [], total: 0, page: 1, pageSize: 20, totalPages: 1, generatedAt: new Date().toISOString() };
const PREFS = { columns: ['name', 'plate', 'status', 'speed', 'lastSeen'], sort: 'name', dir: 'asc', pageSize: 20 };

async function stub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('awcit.lang', 'ar');
    localStorage.setItem('awcit.theme', window.localStorage.getItem('awcit.theme') ?? 'light');
  });
  await page.route('**/api/**', async (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/vehicles') return json(VEHICLES);
    if (path === '/vehicles/table') return json(TABLE);
    if (path === '/vehicles/groups') return json([]);
    if (path === '/preferences/vehicles-table') return json(PREFS);
    if (path === '/preferences/widgets') return json({});
    if (path === '/alerts/rules') return json([]);
    if (path === '/alerts/events') return json({ rows: [], total: 0, page: 1, pageSize: 20, totalPages: 1 });
    if (path === '/geofences') return json([]);
    if (path === '/drivers') return json({ rows: [], total: 0, page: 1, pageSize: 20, totalPages: 1 });
    if (path === '/landmarks') return json([]);
    if (path === '/roads') return json([]);
    if (path === '/shares') return json([]);
    if (path === '/users') return json([]);
    if (path === '/map/config') return json({ esriKey: '' });
    if (path === '/auth/me') return json({ email: 'amrabdo0102@gmail.com', role: 'admin' });
    if (path === '/auth/ws-ticket') return json({ ticket: 'stub' });
    return json({});
  });
  await page.routeWebSocket(/\/ws/, (ws: WebSocketRoute) => { void ws; });
}

/** A cell without its word: the drawing is what has to match between the two dialogs, not the label. */
function drawing(cell: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...cell };
  delete copy.label;
  return copy;
}

test.beforeEach(async ({ context, baseURL }) => {
  // The session markers are readable cookies by design (the token itself is HttpOnly), so the test
  // stands where a signed-in admin stands without a login round trip.
  await context.addCookies([
    { name: 'awcit_signed_in', value: '1', url: baseURL! },
    { name: 'awcit_role', value: 'admin', url: baseURL! },
  ]);
});

/** The vehicle form: the reference strip. */
async function openVehicleForm(page: Page): Promise<void> {
  await page.goto('/vehicles');
  await page.getByRole('button', { name: 'إضافة سيارة' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

/** The alert form: the one the owner said looked different. */
async function openAlertForm(page: Page): Promise<void> {
  await page.goto('/alerts');
  await page.getByRole('button', { name: 'إضافة تنبيه' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

/**
 * The strip's own drawing, read off the browser rather than out of the source, as a snapshot: the
 * locators are resolved here and now, so the numbers stay with the dialog they came from.
 */
async function strip(page: Page) {
  const list = page.getByRole('dialog').getByRole('tablist');
  await expect(list).toBeVisible();
  const box = (await list.boundingBox())!;
  const style = await list.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      display: s.display,
      columns: s.gridTemplateColumns.split(' ').length,
      borderBottom: `${s.borderBottomWidth} ${s.borderBottomColor}`,
      background: s.backgroundColor,
    };
  });
  const cells = await list.getByRole('tab').evaluateAll((els) => els.map((el) => {
    const s = getComputedStyle(el);
    const after = getComputedStyle(el, '::after');
    return {
      label: (el.textContent ?? '').trim(),
      height: s.height,
      fontSize: s.fontSize,
      paddingInlineStart: s.paddingInlineStart,
      borderInlineStart: `${s.borderInlineStartWidth} ${s.borderInlineStartColor}`,
      selected: el.getAttribute('aria-selected'),
      disabled: (el as HTMLButtonElement).disabled,
      fill: s.backgroundColor,
      underline: `${after.height} ${after.backgroundColor}`,
    };
  }));
  return { box, style, cells, count: cells.length };
}

test.describe('the tab strip, desktop, light', () => {
  test('the alert form draws the vehicle form\'s strip', async ({ page }) => {
    await stub(page);
    await openVehicleForm(page);
    const vehicle = await strip(page);
    await page.getByRole('dialog').screenshot({ path: `${SHOTS}/vehicle-light.png` });

    await openAlertForm(page);
    const alert = await strip(page);
    await page.getByRole('dialog').screenshot({ path: `${SHOTS}/alert-light.png` });

    // One strip: the same band, the same row of cells, the same borders and surface.
    expect(vehicle.style.display).toBe('grid');
    expect(alert.style).toEqual(vehicle.style);
    expect(vehicle.style.columns).toBe(6);
    expect(alert.count).toBe(6);
    expect(vehicle.count).toBe(9);

    // The six words the alert form has always had, in its order, on the same cells.
    expect(alert.cells.map((c) => c.label)).toEqual(['الأجهزة', 'النوع', 'الحدود الجغرافية', 'جدول', 'الإخطارات', 'أمر']);
    expect(vehicle.cells.map((c) => c.label)).toContain('الصيانة');

    // The chosen cell: filled with the dialog's surface and underlined with the brand.
    const chosen = vehicle.cells[0];
    expect(chosen.selected).toBe('true');
    expect(chosen.underline).toBe('5px rgb(10, 162, 224)');
    expect(drawing(alert.cells[0])).toEqual(drawing(chosen));

    // An idle cell is the dialog's ink over the band, the same height and type size in both.
    const idle = vehicle.cells[1];
    expect(idle.selected).toBe('false');
    expect(idle.height).toBe(chosen.height);
    expect(drawing(alert.cells[1])).toEqual(drawing(idle));

    // A tab that holds nothing keeps its place, switched off, as the platform draws it.
    expect(vehicle.cells[4]).toMatchObject({ label: 'الصيانة', disabled: true });

    // Every cell starts at the same place: the band is flush with the dialog's edges.
    const dialog = (await page.getByRole('dialog').boundingBox())!;
    expect(Math.round(alert.box.x)).toBe(Math.round(dialog.x));
    expect(Math.round(alert.box.width)).toBe(Math.round(dialog.width));
  });
});

test.describe('the tab strip, desktop, dark', () => {
  test('the same strip on the dark surface', async ({ page }) => {
    await stub(page);
    await page.addInitScript(() => localStorage.setItem('awcit.theme', 'dark'));
    await openVehicleForm(page);
    const vehicle = await strip(page);
    await page.getByRole('dialog').screenshot({ path: `${SHOTS}/vehicle-dark.png` });

    await openAlertForm(page);
    const alert = await strip(page);
    await page.getByRole('dialog').screenshot({ path: `${SHOTS}/alert-dark.png` });

    expect(alert.style).toEqual(vehicle.style);
    expect(drawing(alert.cells[0])).toEqual(drawing(vehicle.cells[0]));
    expect(drawing(alert.cells[1])).toEqual(drawing(vehicle.cells[1]));
    // The dark theme is on, and the strip is drawn on its surface rather than the page's.
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
    expect(vehicle.cells[0].fill).not.toBe(vehicle.style.background);
  });
});

test.describe('the tab strip, phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the alert form splits its row so every word stays whole', async ({ page }) => {
    await stub(page);
    await openVehicleForm(page);
    const vehicle = await strip(page);
    await page.getByRole('dialog').screenshot({ path: `${SHOTS}/vehicle-phone.png` });

    await openAlertForm(page);
    const alert = await strip(page);
    await page.getByRole('dialog').screenshot({ path: `${SHOTS}/alert-phone.png` });

    // The vehicle form keeps its six columns at every width; the alert form splits six into two rows of three.
    expect(vehicle.style.columns).toBe(6);
    expect(alert.style.columns).toBe(3);
    expect(alert.style.display).toBe(vehicle.style.display);
    expect(alert.style.borderBottom).toBe(vehicle.style.borderBottom);

    // The strip is inside the dialog, not scrolling off it.
    const dialog = (await page.getByRole('dialog').boundingBox())!;
    expect(alert.box.width).toBeLessThanOrEqual(dialog.width);
    expect(await page.getByRole('dialog').getByRole('tablist').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

    // Nothing is cut: every label is drawn at its full width inside its cell.
    const cut = await page.getByRole('dialog').getByRole('tab').evaluateAll((cells) =>
      cells.filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent ?? ''));
    expect(cut).toEqual([]);
  });
});

test.describe('the tab strip, the third dialog', () => {
  test('the share form draws it too', async ({ page }) => {
    await stub(page);
    await page.goto('/sharing');
    await page.getByRole('button', { name: 'مشاركة جديدة' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const share = await strip(page);
    await page.getByRole('dialog').screenshot({ path: `${SHOTS}/share-light.png` });

    expect(share.style.display).toBe('grid');
    expect(share.style.columns).toBe(5);
    expect(share.cells.map((c) => c.label)).toEqual(['رئيسي', 'الأجهزة', 'حدود جغرافية', 'المعالم الهامة', 'طرق']);
    expect(share.cells[0]).toMatchObject({ selected: 'true', height: '44px', fontSize: '13px', underline: '5px rgb(10, 162, 224)' });
  });
});
