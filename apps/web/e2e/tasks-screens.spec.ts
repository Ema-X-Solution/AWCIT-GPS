import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

/**
 * The tasks screen, drawn by the real components with the api's answers stubbed.
 *
 * This is the screen's own proof, not the deployment's: every state the platform AWCIT compares with
 * has - the floating panel, the form, its refusal, the edit form with «الحالة», the map picker, the
 * full page with its two tabs, the groups dialog and the import - is captured here, so the owner can
 * put each shot beside the platform's own and see the same thing.
 */
const TASKS = [
  {
    id: 't1', title: 'مهمة تجريبية للاختبار - تحذف', vehicleId: 'v1', vehicleName: 'ALBASET 1002 س ح',
    groupId: 'g1', groupName: 'الرياض', invoiceNo: null, priority: 'normal', kind: 'pickup_delivery',
    pickupAddress: 'محافظة الرياض، منطقة الرياض، السعودية', pickupAt: '2026-12-22T09:30:00.000Z',
    pickupLat: 24.7136, pickupLon: 46.6753, autoStatus: false, deliveryAddress: null, deliveryAt: null,
    comment: null, status: 'in_progress', createdAt: '2026-12-22T05:40:00.000Z', updatedAt: '2026-12-22T05:40:00.000Z',
  },
  {
    id: 't2', title: 'توصيل قطع غيار', vehicleId: 'v2', vehicleName: 'ALBASET 1024 س ح',
    groupId: null, groupName: null, invoiceNo: 'INV-2041', priority: 'high', kind: 'pickup_delivery',
    pickupAddress: 'الدمام، المنطقة الشرقية', pickupAt: null, pickupLat: null, pickupLon: null,
    autoStatus: true, deliveryAddress: 'الخبر', deliveryAt: null, comment: null,
    status: 'new', createdAt: '2026-12-22T04:00:00.000Z', updatedAt: '2026-12-22T04:00:00.000Z',
  },
];

const GROUPS = [
  { id: 'g1', name: 'الرياض', taskCount: 1, createdAt: '', updatedAt: '' },
  { id: 'g2', name: 'المنطقة الشرقية', taskCount: 3, createdAt: '', updatedAt: '' },
];

const VEHICLES = [
  { id: 'v1', name: 'ALBASET 1002 س ح', plate: null, type: null, speedLimitKmh: 120, lat: 24.71, lon: 46.67, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: null, status: 'stopped', batteryPct: null, address: null },
  { id: 'v2', name: 'ALBASET 1024 س ح', plate: null, type: null, speedLimitKmh: 120, lat: 26.42, lon: 50.08, speedKmh: 0, heading: 0, ignition: false, lastPositionAt: null, status: 'idle', batteryPct: null, address: null },
];

const SHOTS = '/downloads/tasks-shots';

async function stub(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('awcit.lang', 'ar'));
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/tasks') {
      const statuses = url.searchParams.get('statuses');
      const rows = statuses ? TASKS.filter((t) => statuses.split(',').includes(t.status)) : TASKS;
      return json({ rows, total: rows.length, limit: 20, offset: 0 });
    }
    if (path === '/tasks/groups') return json(GROUPS);
    if (path === '/vehicles') return json(VEHICLES);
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

test('the panel, its form, its refusal and the picker', async ({ page }) => {
  await stub(page);
  await page.goto('/tasks');
  await expect(page.getByText('مهمة تجريبية للاختبار - تحذف')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/01-panel.png` });

  await page.getByTestId('task-add').click();
  await page.screenshot({ path: `${SHOTS}/02-form-new.png` });

  // The one refusal the platform makes: the pickup address, in Arabic.
  await page.getByTestId('task-save').click();
  await expect(page.getByText('عنوان الاستلام مطلوب')).toBeVisible();
  await page.getByText('عنوان الاستلام مطلوب').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/03-form-refusal.png` });

  await page.getByTestId('task-pick-map').click();
  await expect(page.getByTestId('address-map')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/04-address-picker.png` });
  await page.getByRole('button', { name: 'إغلاق' }).last().click();

  // Back to the list, then into the edit form, which carries «الحالة» and the create form does not.
  await page.getByRole('button', { name: 'إلغاء' }).first().click();
  await page.getByRole('button', { name: 'مهمة تجريبية للاختبار - تحذف' }).first().click();
  await page.screenshot({ path: `${SHOTS}/05-form-edit.png` });
});

test('the full page: table, groups and the import', async ({ page }) => {
  await stub(page);
  await page.goto('/tasks/table');
  await expect(page.getByTestId('task-row').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/06-table.png` });

  await page.getByTestId('tab-groups').click();
  await page.screenshot({ path: `${SHOTS}/07-groups.png` });

  await page.getByTestId('task-table-add').click();
  await page.screenshot({ path: `${SHOTS}/08-group-dialog.png` });
  await page.keyboard.press('Escape');

  await page.getByTestId('tab-tasks').click();
  await page.getByTestId('task-import').click();
  await page.screenshot({ path: `${SHOTS}/09-import.png` });
});
