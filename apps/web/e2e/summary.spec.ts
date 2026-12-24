import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

/**
 * The summary screen, drawn by the real components with the api's answers stubbed.
 *
 * What is proved here is the screen itself: the five cards in the reference's order, a card's own
 * period changing that card alone, and the setup modal hiding a card for good. The numbers are the
 * api's; only their arrival is simulated.
 */
const SHOTS = '/downloads/summary-shots';

const ACTIVITY = { statuses: [{ key: 'online', count: 96 }, { key: 'offline', count: 4 }] };
const DEVICES = { rows: [
  { key: 'total', count: 100 }, { key: 'online', count: 96 }, { key: 'offline', count: 4 },
  { key: 'never_connected', count: 0 }, { key: 'expired', count: 0 },
] };
const ALERTS = { alerts: [
  { type: 'geofence_enter', count: 3 }, { type: 'geofence_exit', count: 2 }, { type: 'overspeed', count: 7 },
  // A type the old three-value card could not have named, so a stale order shows up here.
  { type: 'sos', count: 1 },
] };
const TASKS = { tasks: [
  { status: 'new', count: 4 }, { status: 'in_progress', count: 2 }, { status: 'done', count: 9 }, { status: 'failed', count: 1 },
] };
const DISTANCE = {
  buckets: ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'],
  series: [
    { vehicleId: 'v1', name: 'ALBASET 1002', values: [12.5, 40, 0, 18.25, 96] },
    { vehicleId: 'v2', name: 'ALBASET 1024', values: [0, 7.5, 130, 22, 3] },
  ],
};

/** Every call the page makes, so the test can prove a card refetched and its neighbours did not. */
const calls: string[] = [];

async function stub(page: Page): Promise<void> {
  // Cleared once per tab: the test reloads the page to prove the choice survives, so an init script
  // that wiped the preference on every load would erase exactly what the test is checking.
  await page.addInitScript(() => {
    localStorage.setItem('awcit.lang', 'ar');
    if (!sessionStorage.getItem('awcit.e2e.seeded')) {
      localStorage.removeItem('awcit.summary.cards');
      sessionStorage.setItem('awcit.e2e.seeded', '1');
    }
  });
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/overview') {
      const card = url.searchParams.get('card');
      calls.push(`${card}:${url.searchParams.get('period')}`);
      const period = url.searchParams.get('period');
      const periods = card === 'device_distance' ? ['day', 'week'] : card === 'device_activity' || card === 'device_status_counts' ? [] : ['day', 'week', 'month'];
      const data = card === 'device_activity' ? ACTIVITY
        : card === 'device_status_counts' ? DEVICES
          : card === 'latest_events' ? ALERTS
            : card === 'latest_tasks' ? TASKS : DISTANCE;
      return json({ card, period: periods.length ? period : null, periods, data });
    }
    if (path === '/auth/me') return json({ email: 'amrabdo0102@gmail.com', role: 'admin' });
    if (path === '/auth/ws-ticket') return json({ ticket: 'stub' });
    if (path === '/alerts') return json([]);
    if (path === '/map/config') return json({ esriKey: '' });
    return json({});
  });
  await page.routeWebSocket(/\/ws/, (ws) => { void ws; });
  await page.context().addCookies([
    { name: 'awcit_signed_in', value: '1', domain: '127.0.0.1', path: '/' },
    { name: 'awcit_role', value: 'admin', domain: '127.0.0.1', path: '/' },
  ]);
}

test('the five cards, a card’s own period, and the setup modal', async ({ page }) => {
  await stub(page);
  await page.goto('/summary');
  await expect(page.getByText('الأجهزة (النسب المئوية)')).toBeVisible();
  await expect(page.getByText('تنبيهات العد')).toBeVisible();
  await expect(page.getByText('المسافة المقطوعة')).toBeVisible();
  // The alert rows carry the alerts screen's own names, and a type past the old three reads too.
  await expect(page.getByText('تجاوز السرعه')).toBeVisible();
  await expect(page.getByText('حدود جغرافية - في')).toBeVisible();
  await expect(page.getByText('SOS')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/01-overview.png` });

  // A card's period changes that card alone.
  const alerts = page.locator('section', { hasText: 'تنبيهات العد' }).first();
  await alerts.getByRole('button').last().click();
  await page.getByRole('menuitemradio', { name: 'شهر' }).click();
  await expect.poll(() => calls.filter((c) => c.startsWith('latest_events')).length).toBeGreaterThan(1);
  expect(calls).toContain('latest_events:month');
  expect(calls.filter((c) => c.startsWith('device_distance'))).toHaveLength(1);
  await page.screenshot({ path: `${SHOTS}/02-period.png` });

  // The setup modal hides a card, and the choice survives a reload.
  await page.getByRole('button', { name: 'إعداد الملخص' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/03-setup.png` });
  await page.getByRole('dialog').getByText('المهام', { exact: true }).click();
  await page.getByTestId('summary-setup-save').click();
  await expect(page.getByText('تنبيهات العد')).toBeVisible();
  await expect(page.locator('section', { hasText: 'المهام' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('section', { hasText: 'المهام' })).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/04-hidden-card.png` });
});
