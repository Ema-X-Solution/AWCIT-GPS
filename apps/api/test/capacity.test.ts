import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { capacityBand, readTraccarDeviceLimit, TraccarAccount } from '../src/devices/capacity.logic';

/**
 * The capacity reading, and the two ways it can be wrong.
 *
 * The band is the part an operator acts on, so the boundaries are tested rather than the shape: 80%
 * and 90% are the points where a warning becomes useful, and "full" is the point where the next
 * device is refused. The read is tested against a real socket, because the interesting failure is
 * Traccar not answering at all - and a screen that printed "0 of 500" for that would be worse than
 * one that printed nothing.
 */
describe('capacity band', () => {
  it('is unknown when the limit could not be read', () => {
    expect(capacityBand(10, null)).toBe('unknown');
    expect(capacityBand(10, 0)).toBe('unknown');
    expect(capacityBand(10, -1)).toBe('unknown');
    expect(capacityBand(10, NaN)).toBe('unknown');
  });

  it('warns at 80% and 90%, and is full at the limit', () => {
    expect(capacityBand(399, 500)).toBe('ok');
    expect(capacityBand(400, 500)).toBe('warning');
    expect(capacityBand(449, 500)).toBe('warning');
    expect(capacityBand(450, 500)).toBe('critical');
    expect(capacityBand(499, 500)).toBe('critical');
    expect(capacityBand(500, 500)).toBe('full');
    expect(capacityBand(501, 500)).toBe('full');
  });
});

describe('reading the account limit', () => {
  let server: Server;
  let base: string;
  let answer: { status: number; body: unknown } = { status: 200, body: { deviceLimit: 500 } };
  let account: TraccarAccount;
  const warnings: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      // The path is part of the contract: the allowance is the account's, not the server's.
      if (!req.url?.endsWith('/api/users/7')) {
        res.writeHead(404).end('{}');
        return;
      }
      res.writeHead(answer.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer.body));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    answer = { status: 200, body: { deviceLimit: 500 } };
    account = { url: base, token: 'test-token-not-a-real-one', accountId: 7 };
    warnings.length = 0;
  });

  it("reads the account's own limit, from the account's own path", async () => {
    await expect(readTraccarDeviceLimit(account, fetch, 3000, (m) => warnings.push(m))).resolves.toBe(500);
    expect(warnings).toEqual([]);
  });

  it('answers null when Traccar answers with an error', async () => {
    answer = { status: 403, body: { error: 'forbidden' } };
    await expect(readTraccarDeviceLimit(account, fetch, 3000, (m) => warnings.push(m))).resolves.toBeNull();
    expect(warnings.join(' ')).toContain('403');
  });

  it('answers null when Traccar does not answer at all', async () => {
    await expect(readTraccarDeviceLimit({ ...account, url: 'http://127.0.0.1:9' }, fetch, 1000)).resolves.toBeNull();
  });

  it('answers null without asking when this deployment was never given an account', async () => {
    const asked = jest.fn();
    await expect(
      readTraccarDeviceLimit({ ...account, accountId: null }, asked as unknown as typeof fetch),
    ).resolves.toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it('answers null when the body carries no usable number', async () => {
    answer = { status: 200, body: { deviceLimit: 'many' } };
    await expect(readTraccarDeviceLimit(account, fetch, 3000)).resolves.toBeNull();
  });
});
