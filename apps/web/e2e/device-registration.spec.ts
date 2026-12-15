import { expect, test, Page } from '@playwright/test';
import { E2E_VEHICLE } from './global-setup';

/**
 * The registration form, end to end: the dialog, the api, the database.
 *
 * The bug this suite exists for: the form never sent a protocol, so every device was registered as
 * Teltonika whatever it was, and the route that follows from the protocol was wrong for every GT06.
 * The protocol is now chosen in the dialog and sent, and the route is still the server's to decide.
 */
const ADMIN = { email: 'e2e-admin@awcit.test', password: 'pw-123456' };

async function signIn(page: Page): Promise<void> {
  // English, so the labels this suite reads are the ones in the `en` locale.
  await page.addInitScript(() => localStorage.setItem('awcit.lang', 'en'));
  await page.goto('/login');
  await page.locator('input[type="email"]').fill(ADMIN.email);
  await page.locator('input[type="password"]').fill(ADMIN.password);
  await page.getByRole('button', { name: /sign in|log in|login/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

async function openDevices(page: Page): Promise<void> {
  await page.goto('/devices');
  await expect(page.getByTestId('device-add')).toBeVisible();
}

/** What the api stored for one identifier, read with the session the browser already has. */
async function deviceByImei(page: Page, imei: string) {
  const res = await page.request.get('/api/devices');
  expect(res.ok()).toBeTruthy();
  const all = (await res.json()) as Array<Record<string, unknown>>;
  return all.find((d) => d.imei === imei);
}

async function register(page: Page, imei: string, protocol: string, model?: string): Promise<void> {
  await page.getByTestId('device-add').click();
  await page.getByTestId('device-imei').fill(imei);
  await page.getByTestId('device-protocol').selectOption(protocol);
  if (model) await page.getByTestId('device-model').fill(model);
  await page.getByTestId('device-save').click();
}

test.describe('device registration from the dialog', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await openDevices(page);
  });

  test('Teltonika is registered as a direct device', async ({ page }) => {
    await register(page, '869300000001001', 'teltonika', 'FMB920');
    await expect(page.getByTestId('device-row-869300000001001')).toBeVisible();
    const device = await deviceByImei(page, '869300000001001');
    expect(device).toMatchObject({ protocol: 'teltonika', route: 'direct', model: 'FMB920' });
  });

  test('GT06 is registered as a gateway device, which is the bug this fixes', async ({ page }) => {
    await register(page, '869300000001002', 'gt06', 'GT06N');
    await expect(page.getByTestId('device-row-869300000001002')).toBeVisible();
    const device = await deviceByImei(page, '869300000001002');
    expect(device).toMatchObject({ protocol: 'gt06', route: 'gateway' });
  });

  test('an identifier with leading zeros keeps them', async ({ page }) => {
    await register(page, '000123', 'teltonika');
    await expect(page.getByTestId('device-row-000123')).toBeVisible();
    const device = await deviceByImei(page, '000123');
    expect(device?.imei).toBe('000123');
  });

  test('a text identifier is stored as it was typed', async ({ page }) => {
    // Both protocols in the registry name devices by IMEI, so a text identifier is normalised to its
    // digits for the uniqueness key while the value itself is kept as sent. That is what the next
    // test's duplicate is about.
    await register(page, 'SN-000456', 'teltonika');
    await expect(page.getByTestId('device-row-SN-000456')).toBeVisible();
    const device = await deviceByImei(page, 'SN-000456');
    expect(device?.imei).toBe('SN-000456');
  });

  test('a second identifier that normalises to the same key is refused', async ({ page }) => {
    await register(page, 'XX000456', 'teltonika');
    await expect(page.getByTestId('device-error')).toBeVisible();
    expect(await deviceByImei(page, 'XX000456')).toBeUndefined();
  });

  test('the same identifier twice is refused and the dialog stays open', async ({ page }) => {
    await register(page, '869300000001001', 'teltonika');
    await expect(page.getByTestId('device-error')).toBeVisible();
    await expect(page.getByTestId('device-save')).toBeVisible();
    const res = await page.request.get('/api/devices');
    const all = (await res.json()) as Array<{ imei: string }>;
    expect(all.filter((d) => d.imei === '869300000001001')).toHaveLength(1);
  });

  test('an unsupported protocol is refused by the api', async ({ page }) => {
    const res = await page.request.post('/api/devices', { data: { imei: '869300000001009', protocol: 'not-a-protocol' } });
    expect(res.status()).toBe(400);
    expect(await deviceByImei(page, '869300000001009')).toBeUndefined();
  });

  test('editing the model and the vehicle leaves the identity alone, and survives a refresh', async ({ page }) => {
    const row = page.getByTestId('device-row-869300000001002');
    await row.getByRole('button').last().click();
    await page.getByRole('menuitem', { name: /edit/i }).click();
    await page.getByTestId('device-model').fill('GT06E');
    await page.getByTestId('device-vehicle').selectOption({ label: E2E_VEHICLE });
    await page.getByTestId('device-save').click();
    await expect(page.getByTestId('device-row-869300000001002')).toContainText('GT06E');

    await page.reload();
    const afterReload = page.getByTestId('device-row-869300000001002');
    await expect(afterReload).toContainText('GT06E');
    await expect(afterReload).toContainText(E2E_VEHICLE);

    const device = await deviceByImei(page, '869300000001002');
    expect(device).toMatchObject({ imei: '869300000001002', protocol: 'gt06', route: 'gateway', model: 'GT06E' });
    expect(device?.vehicleId).toBeTruthy();
  });
});
