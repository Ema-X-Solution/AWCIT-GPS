import { AlertNotifier } from '../src/processing/alert-rules/alert-notifier.service';
import {
  AlertNotification, isNonPublicIp, NO_NOTIFICATIONS, parseAddresses, RuleNotifySettings,
  validatedWebhookTarget, webhookPayload,
} from '../src/processing/alert-rules/rule-notifications';

/**
 * Rule notifications executed: the webhook guard (the SSRF surface), address parsing, and the
 * notifier running email, share email and the photo command beside the alert.
 */
const alert: AlertNotification = {
  alertId: 'alert-1', ruleId: 'rule-1', ruleName: 'سرعة', type: 'overspeed', vehicleId: 'vehicle-1',
  occurredAt: new Date('2026-12-25T06:00:00Z'), message: 'تجاوز السرعة', lat: 24.7, lon: 46.6,
  speedKmh: 120, data: { limitKmh: 90 },
};
const settings = (over: Partial<RuleNotifySettings>): RuleNotifySettings => ({ ...NO_NOTIFICATIONS, ...over });

describe('webhook SSRF guard', () => {
  const resolvesTo = (address: string) => async () => [{ address, family: address.includes(':') ? 6 : 4 }];

  it('refuses non-http schemes, credentials, and local names', async () => {
    await expect(validatedWebhookTarget('file:///etc/passwd')).rejects.toThrow(/scheme/);
    await expect(validatedWebhookTarget('gopher://example.com/')).rejects.toThrow(/scheme/);
    await expect(validatedWebhookTarget('https://user:pass@example.com/hook')).rejects.toThrow(/credentials/);
    await expect(validatedWebhookTarget('http://localhost:8082/api')).rejects.toThrow(/local name/);
    await expect(validatedWebhookTarget('http://traccar.internal/api')).rejects.toThrow(/local name/);
    await expect(validatedWebhookTarget('not a url')).rejects.toThrow(/not a URL/);
  });

  it('refuses literal and resolved non-public addresses, metadata included', async () => {
    for (const url of [
      'http://127.0.0.1/admin', 'http://10.0.0.5/', 'http://172.16.1.1/', 'http://192.168.1.1/',
      'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[fe80::1]/',
      'http://[fd00::1]/', 'http://0.0.0.0/', 'http://[::ffff:127.0.0.1]/',
    ]) {
      await expect(validatedWebhookTarget(url)).rejects.toThrow(/non-public/);
    }
    // A public name that resolves privately (rebinding / split DNS) is refused on its answer.
    await expect(validatedWebhookTarget('https://hooks.example.com/x', resolvesTo('10.1.2.3')))
      .rejects.toThrow(/non-public/);
    // One private answer among public ones is enough.
    await expect(validatedWebhookTarget('https://hooks.example.com/x', async () => [
      { address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 },
    ])).rejects.toThrow(/non-public/);
  });

  it('accepts a public target and pins the validated address', async () => {
    const target = await validatedWebhookTarget('https://hooks.example.com:8443/x?y=1', resolvesTo('93.184.216.34'));
    expect(target.address).toBe('93.184.216.34');
    expect(target.url.hostname).toBe('hooks.example.com');
  });

  it('classifies addresses', () => {
    expect(isNonPublicIp('8.8.8.8')).toBe(false);
    expect(isNonPublicIp('100.64.0.1')).toBe(true);
    expect(isNonPublicIp('224.0.0.1')).toBe(true);
    expect(isNonPublicIp('2606:4700:4700::1111')).toBe(false);
    expect(isNonPublicIp('nonsense')).toBe(true);
  });

  it('builds the payload under the rule title', () => {
    const payload = webhookPayload(settings({ webhookTitle: 'تنبيه الأسطول' }), alert);
    expect(payload).toMatchObject({
      title: 'تنبيه الأسطول', event: 'overspeed', alertId: 'alert-1', vehicleId: 'vehicle-1',
      occurredAt: '2026-12-25T06:00:00.000Z', speedKmh: 120,
    });
  });
});

describe('address parsing', () => {
  it('splits semicolons, trims, de-duplicates and drops junk', () => {
    expect(parseAddresses('a@x.test; b@y.test;a@x.test; junk; c@z.test')).toEqual(['a@x.test', 'b@y.test', 'c@z.test']);
    expect(parseAddresses(null)).toEqual([]);
  });
});

describe('the notifier', () => {
  function harness() {
    const sent: Array<{ to: string[]; subject: string; text: string }> = [];
    const commands: Array<Record<string, unknown>> = [];
    const updates: Array<Record<string, unknown>> = [];
    const prisma = {
      device: { findFirst: jest.fn(async () => ({ id: 'device-1', traccarDeviceId: 42 })) },
      deviceCommand: {
        create: jest.fn(async ({ data }: never) => { commands.push(data as Record<string, unknown>); return { id: 'cmd-1' }; }),
        update: jest.fn(async ({ data }: never) => { updates.push(data as Record<string, unknown>); return {}; }),
      },
    };
    const mailer = { send: jest.fn(async (m: never) => { sent.push(m); return true; }) };
    return { notifier: new AlertNotifier(prisma as never, mailer as never), sent, commands, updates };
  }

  it('sends email and share email to their own lists', async () => {
    const { notifier, sent } = harness();
    await notifier.notify(settings({
      emailEnabled: true, emails: 'ops@x.test; fleet@x.test',
      shareEmailEnabled: true, shareEmails: 'customer@y.test',
    }), alert);
    expect(sent.map((m) => m.to)).toEqual(expect.arrayContaining([
      ['ops@x.test', 'fleet@x.test'], ['customer@y.test'],
    ]));
    expect(sent[0].text).toContain('تجاوز السرعة');
  });

  it('a refused webhook target is logged, not thrown, and other channels still run', async () => {
    const { notifier, sent } = harness();
    await expect(notifier.notify(settings({
      webhookEnabled: true, webhookUrl: 'http://169.254.169.254/latest/meta-data/',
      emailEnabled: true, emails: 'ops@x.test',
    }), alert)).resolves.toBeUndefined();
    expect(sent).toHaveLength(1);
  });

  it('sends the photo command through Traccar and logs it like the commands screen', async () => {
    const { notifier, commands, updates } = harness();
    process.env.TRACCAR_URL = 'http://traccar:8082';
    process.env.TRACCAR_TOKEN = 'test-token';
    const fetchMock = jest.fn(async () => ({ status: 202, json: async () => ({ id: 777 }), text: async () => '' }));
    const original = global.fetch;
    global.fetch = fetchMock as never;
    try {
      await notifier.notify(settings({ commandEnabled: true, commandType: 'photo' }), alert);
    } finally {
      global.fetch = original;
      delete process.env.TRACCAR_URL;
      delete process.env.TRACCAR_TOKEN;
    }
    expect(commands[0]).toMatchObject({ deviceId: 'device-1', kind: 'photo', payload: 'camreq:1,3' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toBe('http://traccar:8082/api/commands/send');
    expect(JSON.parse(init.body)).toMatchObject({ deviceId: 42, type: 'custom', attributes: { data: 'camreq:1,3' } });
    expect(updates[0]).toMatchObject({ status: 'queued', queuedCommandId: 777n, attempts: 1 });
  });

  it('an unbuilt command type sends nothing', async () => {
    const { notifier, commands } = harness();
    await notifier.notify(settings({ commandEnabled: true, commandType: 'engine-stop' }), alert);
    expect(commands).toHaveLength(0);
  });
});
