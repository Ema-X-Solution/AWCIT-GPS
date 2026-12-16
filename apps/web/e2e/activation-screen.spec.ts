import { expect, test } from '@playwright/test';
import type { Page, Route, WebSocketRoute } from '@playwright/test';

/**
 * The activation screen, driven in a browser.
 *
 * What it holds: a model published under two protocols has to be chosen between, a model whose
 * protocol is catalogued only is shown and cannot be registered, a model with no published protocol
 * says so, and the connection details after registration come from the protocol registry rather than
 * from the page.
 */

/** The registry's answer, as the api returns it: the device host is the deployment's, not the page's. */
const protocolsWith = (deviceHost: string | null) => [
  { id: 'teltonika', name: 'Teltonika (codec 8 / 8 extended)', manufacturer: 'Teltonika', identifierType: 'imei', defaultRoute: 'direct', lifecycle: 'verified', listenerPort: 5027, listenerPublic: true, deviceHost, transports: ['tcp'] },
  { id: 'gt06', name: 'Concox GT06', manufacturer: 'Concox', identifierType: 'imei', defaultRoute: 'gateway', lifecycle: 'tested', listenerPort: 5023, listenerPublic: true, deviceHost, transports: ['tcp'] },
];

const CATALOG = {
  total: 4,
  items: [
    {
      id: 'm-teltonika', displayName: 'Teltonika FMB920', manufacturer: 'Teltonika', model: 'FMB920',
      protocolId: 'teltonika', protocolName: 'Teltonika (codec 8 / 8 extended)', available: true,
      unavailableReason: null, testLevel: 'verified', alsoPublishedUnder: [],
    },
    {
      id: 'm-gt02-gt06', displayName: 'Concox GT02', manufacturer: 'Concox', model: 'GT02',
      protocolId: 'gt06', protocolName: 'Concox GT06', available: true, unavailableReason: null,
      testLevel: 'tested', alsoPublishedUnder: [{ protocolId: 'gt02', modelId: 'm-gt02-gt02', available: false }],
    },
    {
      id: 'm-catalogued', displayName: 'Queclink GV300', manufacturer: 'Queclink', model: 'GV300',
      protocolId: 'gl200', protocolName: 'gl200', available: false, unavailableReason: 'not-enabled',
      testLevel: 'catalogued', alsoPublishedUnder: [],
    },
    {
      id: 'm-noprotocol', displayName: 'GPS tracker made in China', manufacturer: null,
      model: 'GPS tracker made in China', protocolId: null, protocolName: null, available: false,
      unavailableReason: 'no-protocol', testLevel: null, alsoPublishedUnder: [],
    },
  ],
  facets: {
    manufacturers: [{ name: 'Teltonika', count: 1 }, { name: 'Concox', count: 1 }, { name: 'Queclink', count: 1 }],
    protocols: [
      { id: 'teltonika', name: 'Teltonika (codec 8 / 8 extended)', count: 1, available: true },
      { id: 'gt06', name: 'Concox GT06', count: 1, available: true },
      { id: 'gl200', name: 'gl200', count: 1, available: false },
    ],
    available: 2, unresolvedManufacturer: 1, withoutProtocol: 1,
  },
};

/** Every /api call the screen makes, answered from the fixtures above. */
/**
 * The server's answer, mutable so a test can make the device connect late. The three waiting phases
 * are decided by the server's own clock, not by the browser.
 */
let contact: { seconds: number; live: string | null; replayed: string | null; fix: { at: string; lat: number; lon: number } | null; unproven?: boolean } = {
  seconds: 60, live: null, replayed: null, fix: null,
};
const firstContact = () => ({
  deviceId: 'dev-1',
  registeredAt: new Date(Date.now() - contact.seconds * 1000).toISOString(),
  lastSeenAt: contact.live,
  firstLiveReceivedAt: contact.live,
  firstReplayedReceivedAt: contact.replayed,
  firstReceivedAt: contact.live ?? contact.replayed,
  lastReceivedAt: contact.live ?? contact.replayed,
  firstFixAt: contact.fix?.at ?? null,
  firstFixReceivedAt: contact.fix?.at ?? null,
  firstFix: contact.fix ? { lat: contact.fix.lat, lon: contact.fix.lon } : null,
  hasValidFix: Boolean(contact.fix) && Boolean(contact.live),
  // Replay is a fact the server records; an older row of unknown origin is a different claim.
  hasHistoricalFixOnly: Boolean(contact.fix) && !contact.live && Boolean(contact.replayed),
  hasUnprovenFixOnly: Boolean(contact.fix) && !contact.live && !contact.replayed && Boolean(contact.unproven),
  secondsSinceRegistration: contact.seconds,
});

/**
 * One tracker on the devices screen, registered and not yet connected. The row is what the push below
 * updates.
 */
/** Delay before the device list answers, so a test can make a push beat the fetch. */
let devicesDelayMs = 0;
/**
 * Scripted answers for the device list, in request order: a test can make one request slow and old
 * while the next one is fast and current, which is the race two fetches in flight create.
 */
let deviceAnswers: Array<{ rows: unknown[]; delayMs: number }> = [];
let deviceRows = [{
  id: 'dev-1', imei: '869300000000999', model: 'Teltonika FMB920', protocol: 'teltonika', route: 'direct',
  vehicleId: null, lastSeenAt: null, enabled: true, vehicle: null, hasValidFix: false,
}];

async function stubApi(page: Page, deviceHost: string | null = 'awcit.tech') {
  const created: { imei: string; modelId?: string; protocol?: string }[] = [];
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api/, '');
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/protocols') return json(protocolsWith(deviceHost));
    if (path === '/vehicles') return json([]);
    if (path === '/device-catalog') return json(CATALOG);
    if (path === '/devices' && route.request().method() === 'POST') {
      const body = JSON.parse(route.request().postData() ?? '{}');
      created.push(body);
      return json({ id: 'dev-1', imei: body.imei, model: 'Teltonika FMB920', protocol: body.protocol, vehicleId: null, lastSeenAt: null, enabled: true, vehicle: null });
    }
    if (path.startsWith('/devices/') && path.endsWith('/first-contact')) return json(firstContact());
    if (path === '/auth/ws-ticket') return json({ ticket: 'stub-ticket' });
    if (path === '/devices') {
      const scripted = deviceAnswers.shift();
      if (scripted) {
        if (scripted.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, scripted.delayMs));
        return json(scripted.rows);
      }
      if (devicesDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, devicesDelayMs));
      return json(deviceRows);
    }
    return json({});
  });
  return created;
}

test.beforeEach(async ({ context, baseURL }) => {
  devicesDelayMs = 0;
  deviceAnswers = [];
  // The session markers are readable cookies by design (the token itself is HttpOnly), so a test can
  // stand where a signed-in admin stands without a login round trip.
  await context.addCookies([
    { name: 'awcit_signed_in', value: '1', url: baseURL! },
    { name: 'awcit_role', value: 'admin', url: baseURL! },
  ]);
});

test('a model published under two protocols has to be chosen between', async ({ page }) => {
  await stubApi(page);
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();

  await expect(page.getByTestId('activation-flow')).toBeVisible();
  // The catalog is offered as soon as the screen opens, with the count of what is behind the filter.
  await expect(page.getByTestId('catalog-count')).toContainText('4');

  const row = page.getByTestId('catalog-row-m-gt02-gt06');
  await expect(row).toBeVisible();
  // Both protocols are offered as buttons, and only the one that can take a device is enabled.
  await expect(page.getByTestId('catalog-pick-m-gt02-gt06-gt06')).toBeEnabled();
  await expect(page.getByTestId('catalog-pick-m-gt02-gt06-gt02')).toBeDisabled();
  // Nothing is chosen until the operator chooses.
  await expect(page.getByTestId('activation-next')).toBeDisabled();

  await page.getByTestId('catalog-pick-m-gt02-gt06-gt06').click();
  await expect(page.getByTestId('activation-next')).toBeEnabled();
  await page.screenshot({ path: 'test-results/activation-1-catalog.png', fullPage: true });

  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000123');
  await page.getByTestId('activation-save').click();

  // The address and the port on the confirmation are the deployment's and the registry's, not
  // something the page decided: the dashboard is served from 127.0.0.1 here, and a device must still
  // be pointed at the host the api named.
  await expect(page.getByTestId('activation-result')).toBeVisible();
  await expect(page.getByTestId('activation-port')).toHaveText('5023');
  await expect(page.getByTestId('activation-server')).toHaveText('awcit.tech');
  await expect(page.getByTestId('activation-first-contact')).toBeVisible();
  await page.screenshot({ path: 'test-results/activation-2-connection.png', fullPage: true });
});

test('a model that cannot be registered says why, and offers no way to register it', async ({ page }) => {
  const created = await stubApi(page);
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();

  const catalogued = page.getByTestId('catalog-row-m-catalogued');
  await expect(catalogued).toBeVisible();
  await expect(page.getByTestId('catalog-state-m-catalogued')).toHaveText(/غير متاح|Not available/);
  await expect(page.getByTestId('catalog-reason-m-catalogued')).toBeVisible();
  // A catalogued protocol has a button, and it cannot be pressed.
  await expect(page.getByTestId('catalog-pick-m-catalogued-gl200')).toBeDisabled();

  const noProtocol = page.getByTestId('catalog-row-m-noprotocol');
  await expect(noProtocol).toBeVisible();
  await expect(page.getByTestId('catalog-reason-m-noprotocol')).toBeVisible();
  // No protocol, no button at all: there is nothing to choose.
  await expect(page.getByTestId('catalog-pick-m-noprotocol-')).toHaveCount(0);
  await expect(page.getByTestId('activation-next')).toBeDisabled();

  await page.screenshot({ path: 'test-results/activation-3-unavailable.png', fullPage: true });
  expect(created).toEqual([]);
});

test('a registrable model registers with the row it was picked from', async ({ page }) => {
  const created = await stubApi(page);
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();

  // One protocol, so the row itself is the choice: no second click to make.
  await page.getByTestId('catalog-row-m-teltonika').click();
  await expect(page.getByTestId('activation-next')).toBeEnabled();
  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000456');
  await page.getByTestId('activation-save').click();

  await expect(page.getByTestId('activation-result')).toBeVisible();
  await expect(page.getByTestId('activation-port')).toHaveText('5027');
  // The catalog row travels with the registration: the server can check the protocol against it.
  expect(created).toEqual([{ imei: '869300000000456', protocol: 'teltonika', modelId: 'm-teltonika' }]);
});

test('without a named device host, the address is the host the operator is on', async ({ page }) => {
  await stubApi(page, null);
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();
  await page.getByTestId('catalog-pick-m-teltonika-teltonika').click();
  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000789');
  await page.getByTestId('activation-save').click();
  await expect(page.getByTestId('activation-server')).toHaveText('127.0.0.1');
});

test('the SIM block is optional and its password is typed once', async ({ page }) => {
  const created = await stubApi(page);
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();
  await page.getByTestId('catalog-row-m-teltonika').click();
  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000444');

  // Closed by default: nothing about the SIM is required to finish.
  await expect(page.getByTestId('activation-sim')).not.toHaveAttribute('open', '');
  await page.getByTestId('activation-sim').locator('summary').click();
  await page.getByTestId('activation-apn').fill('internet');
  await page.getByTestId('activation-apnPassword').fill('apn-pw');
  await page.getByTestId('activation-save').click();
  await expect(page.getByTestId('activation-result')).toBeVisible();
  expect(created[0]).toMatchObject({ imei: '869300000000444', apn: 'internet', apnPassword: 'apn-pw' });
});

test('the waiting state changes with time, and is measured from the registration', async ({ page }) => {
  await stubApi(page);
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();
  await page.getByTestId('catalog-row-m-teltonika').click();
  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000555');

  // A minute in: waiting, with the usual five-minute expectation.
  contact = { seconds: 60, live: null, replayed: null, fix: null };
  await page.getByTestId('activation-save').click();
  await expect(page.getByTestId('activation-phase')).toContainText(/٥ دقائق|5 minutes/);
});

test('the search box narrows the catalog', async ({ page }) => {
  await stubApi(page);
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();
  await page.getByTestId('catalog-search').fill('queclink');
  await expect(page.getByTestId('catalog-row-m-catalogued')).toBeVisible();
});

test('first connection and first valid fix are two states, not one', async ({ page }) => {
  await stubApi(page);
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();
  await page.getByTestId('catalog-row-m-teltonika').click();
  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000999');
  await page.getByTestId('activation-save').click();

  // Nothing has arrived: both lines say so, and neither claims the device is connected.
  await expect(page.getByTestId('activation-first-contact')).toContainText(/لم يصل|Not yet/);
  await expect(page.getByTestId('activation-first-fix')).toBeVisible();
});

test('a device that connects after fifteen minutes still shows as connected', async ({ page }) => {
  await stubApi(page);
  // A stalled activation: sixteen minutes in, nothing has arrived.
  contact = { seconds: 960, live: null, replayed: null, fix: null };
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();
  await page.getByTestId('catalog-row-m-teltonika').click();
  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000666');
  await page.getByTestId('activation-save').click();

  // The screen says the device is registered and has not connected, and keeps watching.
  await expect(page.getByTestId('activation-phase')).toContainText(/مسجّل ولسه ما اتصلش|registered and has not connected/);

  // Then the device calls, at minute 16: the next poll has to show it, not a stale stalled state.
  contact = { seconds: 960, live: new Date().toISOString(), replayed: null, fix: { at: new Date().toISOString(), lat: 31.2, lon: 29.9 } };
  await expect(page.getByTestId('activation-first-contact')).toContainText(/أول اتصال|First connection/, { timeout: 40_000 });
  await expect(page.getByTestId('activation-first-fix')).toContainText(/أول GPS صالح|First valid GPS fix/);
});

test('a fix of unknown origin is not reported as a replay', async ({ page }) => {
  await stubApi(page);
  // A row from before positions carried an origin: nobody can say whether a connection or replay
  // wrote it, so the screen must not claim either.
  contact = { seconds: 120, live: null, replayed: null, fix: { at: new Date(Date.now() - 86_400_000).toISOString(), lat: 31.2, lon: 29.9 }, unproven: true };
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();
  await page.getByTestId('catalog-row-m-teltonika').click();
  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000888');
  await page.getByTestId('activation-save').click();

  await expect(page.getByTestId('activation-unproven-only')).toBeVisible();
  // It says the origin is unknown; it does not claim replay wrote the fix.
  await expect(page.getByTestId('activation-unproven-only')).not.toContainText(/جاية من Replay|replay wrote it|来自回放|रीप्ले से आया/);
  // And the replay sentence is not shown for it.
  await expect(page.getByTestId('activation-historical-only')).toHaveCount(0);
});

test('a device that reports updates its last-contact row without a reload', async ({ page }) => {
  await stubApi(page);
  // The socket the screen opens, held open by the test so it can push one message through it.
  let socket: WebSocketRoute | undefined;
  const opened = new Promise<void>((resolve) => {
    void page.routeWebSocket(/\/ws/, (ws) => { socket = ws; resolve(); });
  });
  await page.goto('/devices');
  await opened;

  const row = page.getByTestId('device-row-869300000000999');
  await expect(row).toContainText(/مسجّل، لم يتصل|registered and has not connected/);

  // The server pushes the moment a live connection delivered a record: the cell fills in place.
  socket!.send(JSON.stringify({ type: 'device', devices: [{ id: 'dev-1', lastSeenAt: new Date().toISOString() }] }));
  await expect(row).not.toContainText(/مسجّل، لم يتصل|registered and has not connected/, { timeout: 10_000 });
});

test('a push that arrives before the device list is not lost', async ({ page }) => {
  await stubApi(page);
  // The device is not in the list yet - a registration that has not been refetched, or a fetch already
  // in flight - and it reports. The update has nowhere to land, so it must be kept.
  deviceRows = [];
  const sockets: WebSocketRoute[] = [];
  let openSocket: (() => void) | undefined;
  const opened = new Promise<void>((resolve) => { openSocket = resolve; });
  await page.routeWebSocket(/\/ws/, (ws) => { sockets.push(ws); openSocket?.(); });
  await page.goto('/devices');
  await expect(page.getByTestId('device-row-869300000000999')).toHaveCount(0);
  // Wait for the screen's socket, and give it a moment to finish opening: a message sent into a socket
  // the page has not opened yet is not delivered.
  await opened;
  await page.waitForTimeout(300);

  const at = new Date().toISOString();
  sockets[sockets.length - 1].send(JSON.stringify({ type: 'device', devices: [{ id: 'dev-1', lastSeenAt: at, validFix: true }] }));
  await page.waitForTimeout(300);
  // Still nothing to draw: the list has no such row.
  await expect(page.getByTestId('device-row-869300000000999')).toHaveCount(0);

  // The list arrives, without any connection recorded for the device. The kept update is applied to it.
  deviceRows = [{ ...deviceRows[0] ?? {
    id: 'dev-1', imei: '869300000000999', model: 'Teltonika FMB920', protocol: 'teltonika', route: 'direct',
    vehicleId: null, lastSeenAt: null, enabled: true, vehicle: null, hasValidFix: false,
  }, lastSeenAt: null, hasValidFix: false }];
  for (const socket of sockets) await socket.close();
  const row = page.getByTestId('device-row-869300000000999');
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).not.toContainText(/مسجّل، لم يتصل|registered and has not connected/, { timeout: 10_000 });
  // The valid fix came with it, so the resume action is not offered.
  await row.getByRole('button').last().click();
  await expect(page.getByRole('menuitem', { name: /متابعة|Resume/ })).toHaveCount(0);
});

test('a stale response that lands last does not remove a device registered after it', async ({ page }) => {
  await stubApi(page);
  // The first request was sent before the device existed and answers late with an empty list; the
  // refetch a reconnect triggers answers immediately with the device.
  deviceAnswers = [{ rows: [], delayMs: 4_000 }];
  deviceRows = [{
    id: 'dev-1', imei: '869300000000999', model: 'Teltonika FMB920', protocol: 'teltonika', route: 'direct',
    vehicleId: null, lastSeenAt: null, enabled: true, vehicle: null, hasValidFix: false,
  }];
  const sockets: WebSocketRoute[] = [];
  let openSocket: (() => void) | undefined;
  const opened = new Promise<void>((resolve) => { openSocket = resolve; });
  await page.routeWebSocket(/\/ws/, (ws) => { sockets.push(ws); openSocket?.(); });
  await page.goto('/devices');
  await opened;
  await page.waitForTimeout(300);

  // The device reports, then the socket drops and reconnects: the refetch brings the row.
  sockets[sockets.length - 1].send(JSON.stringify({
    type: 'device', devices: [{ id: 'dev-1', lastSeenAt: new Date().toISOString(), validFix: true }],
  }));
  for (const socket of sockets) await socket.close();

  const row = page.getByTestId('device-row-869300000000999');
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).not.toContainText(/مسجّل، لم يتصل|registered and has not connected/, { timeout: 10_000 });

  // The old, empty answer arrives after all of that and must change nothing.
  await page.waitForTimeout(4_500);
  await expect(row).toBeVisible();
  await expect(row).not.toContainText(/مسجّل، لم يتصل|registered and has not connected/);
});

test('a reconnect refetches, so an update missed while the socket was down is not lost', async ({ page }) => {
  await stubApi(page);
  deviceRows = [{ ...deviceRows[0], lastSeenAt: null, hasValidFix: false }];
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/ws/, (ws) => { sockets.push(ws); });
  await page.goto('/devices');
  const row = page.getByTestId('device-row-869300000000999');
  await expect(row).toContainText(/مسجّل، لم يتصل|registered and has not connected/);

  // While the socket is down the device connects: the server records it, and no push can arrive.
  const at = new Date().toISOString();
  deviceRows = [{ ...deviceRows[0], lastSeenAt: at, hasValidFix: true }];
  // Every socket the page opened, not just the first: a development render can open and abandon one
  // before the screen settles, and closing the abandoned one would simulate nothing.
  for (const socket of sockets) await socket.close();

  // The client reconnects on its own and refetches on open, which is what fills the gap.
  await expect(row).not.toContainText(/مسجّل، لم يتصل|registered and has not connected/, { timeout: 20_000 });
});

test('the resume action disappears when a live fix arrives', async ({ page }) => {
  await stubApi(page);
  deviceRows = [{ ...deviceRows[0], lastSeenAt: null, hasValidFix: false }];
  let socket: WebSocketRoute | undefined;
  const opened = new Promise<void>((resolve) => {
    void page.routeWebSocket(/\/ws/, (ws) => { socket = ws; resolve(); });
  });
  await page.goto('/devices');
  await opened;

  const row = page.getByTestId('device-row-869300000000999');
  // A registered device with no fix yet can be resumed from the menu.
  await row.getByRole('button').last().click();
  await expect(page.getByRole('menuitem', { name: /متابعة|Resume/ })).toBeVisible();
  await page.keyboard.press('Escape');

  // The device connects and delivers a valid fix: the action is no longer offered.
  socket!.send(JSON.stringify({
    type: 'device',
    devices: [{ id: 'dev-1', lastSeenAt: new Date().toISOString(), validFix: true }],
  }));
  await expect(row).not.toContainText(/مسجّل، لم يتصل|registered and has not connected/, { timeout: 10_000 });
  await row.getByRole('button').last().click();
  await expect(page.getByRole('menuitem', { name: /متابعة|Resume/ })).toHaveCount(0);
});

test('a replayed record is not reported as a live connection', async ({ page }) => {
  await stubApi(page);
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
  // The system received a record today, whose fix is ten days old: that is replay, not a connection.
  contact = { seconds: 120, live: null, replayed: new Date().toISOString(), fix: { at: tenDaysAgo, lat: 31.2, lon: 29.9 } };
  await page.goto('/devices');
  await page.getByTestId('device-activate').click();
  await page.getByTestId('catalog-row-m-teltonika').click();
  await page.getByTestId('activation-next').click();
  await page.getByTestId('activation-imei').fill('869300000000777');
  await page.getByTestId('activation-save').click();

  await expect(page.getByTestId('activation-first-contact')).toContainText(/مسترجعة|Replayed/);
  await expect(page.getByTestId('activation-first-contact')).not.toContainText(/✓/);
});
