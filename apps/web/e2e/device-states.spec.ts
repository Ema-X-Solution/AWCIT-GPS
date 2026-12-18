import { expect, test } from '@playwright/test';
import type { Page, Route, WebSocketRoute } from '@playwright/test';

/**
 * The devices screen's state column and capacity line, in a browser.
 *
 * The unit tests prove the state machine; this proves the screen uses it - the six states are drawn
 * from the facts the api returns, and the capacity line reads the account's allowance rather than
 * counting rows. Both are the reason the screen exists: an operator looking at a device that is
 * connected and not moving has to be told whether the problem is the antenna or the device's clock.
 */
const HOUR = 60 * 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** One device per state, from the facts the api returns - not from anything the screen invents. */
const device = (over: Record<string, unknown>) => ({
  id: String(over.imei), imei: '869300000000000', model: null, protocol: 'teltonika', vehicleId: null,
  lastSeenAt: null, enabled: true, vehicle: null, route: 'direct', traccarDeviceId: null,
  linkAttemptedAt: null, hasValidFix: false, futureRejectedAt: null, ...over,
});

const ROWS = [
  // A gateway device whose link has not been attempted yet.
  device({ imei: '869300000000001', route: 'gateway', traccarDeviceId: null, linkAttemptedAt: null }),
  // A gateway device whose last link attempt failed.
  device({ imei: '869300000000002', route: 'gateway', traccarDeviceId: null, linkAttemptedAt: ago(60_000) }),
  // Linked, never called.
  device({ imei: '869300000000003', route: 'gateway', traccarDeviceId: 12, lastSeenAt: null }),
  // Connected, no valid fix yet.
  device({ imei: '869300000000004', traccarDeviceId: 13, lastSeenAt: ago(30_000), hasValidFix: false }),
  // The first fix arrived.
  device({ imei: '869300000000005', traccarDeviceId: 14, lastSeenAt: ago(30_000), hasValidFix: true }),
  // Connected and refused, because its own clock is ahead of ours.
  device({ imei: '869300000000006', traccarDeviceId: 15, lastSeenAt: ago(5_000), hasValidFix: false, futureRejectedAt: ago(5_000) }),
  // Refused long ago: the state has to have cleared by itself.
  device({ imei: '869300000000007', traccarDeviceId: 16, lastSeenAt: ago(2 * HOUR), hasValidFix: true, futureRejectedAt: ago(2 * HOUR) }),
];

const CAPACITY = { used: 412, limit: 500, band: 'warning' };

async function stubApi(page: Page, capacity: unknown = CAPACITY): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('awcit.lang', 'en'));
  // The session cookie is not what is being tested here; the screen reads its role from the token.
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/devices/capacity') return json(capacity);
    if (path === '/devices') return json(ROWS);
    if (path === '/vehicles') return json([]);
    if (path === '/protocols') return json([]);
    if (path === '/auth/ws-ticket') return json({ ticket: 'stub-ticket' });
    return json({});
  });
  await page.routeWebSocket(/\/ws/, (ws: WebSocketRoute) => { void ws; });
  await page.goto('/devices');
}

test.beforeEach(async ({ context, baseURL }) => {
  // The session markers are readable cookies by design (the token itself is HttpOnly), so the test
  // stands where a signed-in admin stands without a login round trip.
  await context.addCookies([
    { name: 'awcit_signed_in', value: '1', url: baseURL! },
    { name: 'awcit_role', value: 'admin', url: baseURL! },
  ]);
});

test.describe('the device states on the devices screen', () => {
  test('draws the state each device is actually in', async ({ page }) => {
    await stubApi(page);
    const state = (imei: string) => page.getByTestId(`device-row-${imei}`).locator('[data-testid^="device-state-"]');

    await expect(state('869300000000001')).toHaveAttribute('data-state', 'preparing');
    await expect(state('869300000000002')).toHaveAttribute('data-state', 'link-retrying');
    await expect(state('869300000000003')).toHaveAttribute('data-state', 'linked-waiting');
    await expect(state('869300000000004')).toHaveAttribute('data-state', 'connected-no-fix');
    await expect(state('869300000000005')).toHaveAttribute('data-state', 'first-fix');
    // The clock is the reason this device is not moving, so it is the state, not "waiting for a fix".
    await expect(state('869300000000006')).toHaveAttribute('data-state', 'future-time');
    // Two hours later the refusal has expired: a corrected clock does not leave a permanent flag.
    await expect(state('869300000000007')).toHaveAttribute('data-state', 'first-fix');
  });

  test('shows the account allowance as a number and a band', async ({ page }) => {
    await stubApi(page);
    const line = page.getByTestId('capacity-warning');
    await expect(line).toBeVisible();
    await expect(line).toContainText('412');
    await expect(line).toContainText('500');
  });

  test('says the capacity could not be read instead of printing a zero', async ({ page }) => {
    await stubApi(page, { used: 412, limit: null, band: 'unknown' });
    const line = page.getByTestId('capacity-unknown');
    await expect(line).toBeVisible();
    await expect(line).toContainText(/could not be read/i);
    await expect(line).not.toContainText('0 /');
  });

  test('shows a full account as full', async ({ page }) => {
    await stubApi(page, { used: 500, limit: 500, band: 'full' });
    await expect(page.getByTestId('capacity-full')).toBeVisible();
  });
});
