import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

/**
 * The tasks screen in an installer's hand: the panel takes the width of a phone, the form scrolls
 * inside it, and the table page never pushes the page sideways - it scrolls inside its own box, the
 * way the platform's own screens do.
 */
const TASK = {
  id: 't1', title: 'مهمة تجريبية للاختبار - تحذف', vehicleId: 'v1', vehicleName: 'ALBASET 1002 س ح',
  groupId: null, groupName: null, invoiceNo: null, priority: 'normal', kind: 'pickup_delivery',
  pickupAddress: 'محافظة الرياض، منطقة الرياض، السعودية', pickupAt: null, pickupLat: null, pickupLon: null,
  autoStatus: false, deliveryAddress: null, deliveryAt: null, comment: null, status: 'in_progress',
  createdAt: '', updatedAt: '',
};

async function stub(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('awcit.lang', 'ar'));
  await page.route('**/api/**', async (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/tasks') return json({ rows: [TASK], total: 1, limit: 20, offset: 0 });
    if (path === '/tasks/groups') return json([]);
    if (path === '/vehicles') return json([]);
    if (path === '/map/config') return json({ esriKey: '' });
    if (path === '/auth/me') return json({ email: 'a@b.c', role: 'admin' });
    if (path === '/auth/ws-ticket') return json({ ticket: 'x' });
    return json({});
  });
  await page.routeWebSocket(/\/ws/, (ws) => { void ws; });
  await page.context().addCookies([
    { name: 'awcit_signed_in', value: '1', domain: '127.0.0.1', path: '/' },
    { name: 'awcit_role', value: 'admin', domain: '127.0.0.1', path: '/' },
  ]);
}

test('the panel and the table at phone width', async ({ page }) => {
  await stub(page);
  await page.goto('/tasks');
  await expect(page.getByText('مهمة تجريبية للاختبار - تحذف')).toBeVisible();
  await page.screenshot({ path: '/downloads/tasks-shots/10-mobile-panel.png' });

  await page.getByTestId('task-add').click();
  await page.screenshot({ path: '/downloads/tasks-shots/11-mobile-form.png' });

  await page.goto('/tasks/table');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(wide).toBe(false);
  await page.screenshot({ path: '/downloads/tasks-shots/12-mobile-table.png' });
});
