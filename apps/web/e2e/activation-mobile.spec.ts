import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';

/**
 * The activation screen at phone width.
 *
 * An installer registers a device standing next to a vehicle, so the flow has to work in one hand:
 * the search box, the catalog list and the two steps all fit, nothing is pushed off the screen, and
 * the unavailable rows still say why they cannot be used.
 */
const PROTOCOLS = [
  { id: 'teltonika', name: 'Teltonika (codec 8 / 8 extended)', manufacturer: 'Teltonika', identifierType: 'imei', defaultRoute: 'direct', lifecycle: 'verified', listenerPort: 5027, listenerPublic: true, deviceHost: 'awcit.tech', transports: ['tcp'] },
  { id: 'gt06', name: 'Concox GT06', manufacturer: 'Concox', identifierType: 'imei', defaultRoute: 'gateway', lifecycle: 'tested', listenerPort: 5023, listenerPublic: true, deviceHost: 'awcit.tech', transports: ['tcp'] },
];

const CATALOG = {
  total: 2,
  items: [
    { id: 'm-teltonika', displayName: 'Teltonika FMB920', manufacturer: 'Teltonika', model: 'FMB920', protocolId: 'teltonika', protocolName: 'Teltonika (codec 8 / 8 extended)', available: true, unavailableReason: null, testLevel: 'verified', alsoPublishedUnder: [] },
    { id: 'm-catalogued', displayName: 'Queclink GV300', manufacturer: 'Queclink', model: 'GV300', protocolId: 'gl200', protocolName: 'gl200', available: false, unavailableReason: 'not-enabled', testLevel: 'catalogued', alsoPublishedUnder: [] },
  ],
  facets: { manufacturers: [{ name: 'Teltonika', count: 1 }], protocols: [{ id: 'teltonika', name: 'Teltonika', count: 1, available: true }], available: 1, unresolvedManufacturer: 0, withoutProtocol: 0 },
};

async function stub(page: Page) {
  await page.route('**/api/**', async (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/protocols') return json(PROTOCOLS);
    if (path === '/vehicles') return json([]);
    if (path === '/device-catalog') return json(CATALOG);
    if (path === '/devices' && route.request().method() === 'POST') {
      return json({ id: 'dev-1', imei: '869300000000111', model: 'Teltonika FMB920', protocol: 'teltonika', vehicleId: null, lastSeenAt: null, enabled: true, vehicle: null });
    }
    if (path.startsWith('/devices/') && path.endsWith('/first-contact')) {
      return json({ deviceId: 'dev-1', lastSeenAt: null, firstRecordAt: null, firstFixAt: null, firstFix: null });
    }
    if (path === '/devices') return json([]);
    return json({});
  });
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    { name: 'awcit_signed_in', value: '1', url: baseURL! },
    { name: 'awcit_role', value: 'admin', url: baseURL! },
  ]);
});

test('the whole activation flow fits a phone', async ({ page }) => {
  await stub(page);
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();
  await expect(page.getByTestId('activation-flow')).toBeVisible();

  // Nothing sticks out sideways: a horizontal scrollbar on a phone hides the action button.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await expect(page.getByTestId('catalog-row-m-teltonika')).toBeVisible();
  await expect(page.getByTestId('catalog-reason-m-catalogued')).toBeVisible();
  await page.screenshot({ path: 'test-results/activation-mobile-1-catalog.png', fullPage: true });

  await page.getByTestId('catalog-row-m-teltonika').click();
  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000111');
  await page.getByTestId('activation-save').click();

  await expect(page.getByTestId('activation-result')).toBeVisible();
  await expect(page.getByTestId('activation-port')).toHaveText('5027');
  await page.screenshot({ path: 'test-results/activation-mobile-2-connection.png', fullPage: true });
});
