import {
  deviceAuthMode,
  deviceAuthVerdict,
  directIpAllowed,
  hashDeviceSecret,
  verifyDeviceSecret,
} from '../src/forward/device-auth';
import { ForwardIngest } from '../src/forward/forward-ingest.service';
import { ForwardRecord } from '../src/forward/traccar-payload';

/**
 * Optional device authentication: off by default (existing devices unaffected), audit counts
 * without refusing, enforce refuses and dead-letters. The Teltonika login frame has no credential
 * field, so the direct socket's check is the source-IP allowlist.
 */
describe('deviceAuthMode', () => {
  it('is off unless explicitly set', () => {
    expect(deviceAuthMode({})).toBe('off');
    expect(deviceAuthMode({ REQUIRE_DEVICE_AUTH: '0' })).toBe('off');
    expect(deviceAuthMode({ REQUIRE_DEVICE_AUTH: 'audit' })).toBe('audit');
    expect(deviceAuthMode({ REQUIRE_DEVICE_AUTH: '1' })).toBe('enforce');
  });
});

describe('deviceAuthVerdict', () => {
  const hash = hashDeviceSecret('correct horse');
  it('accepts the provisioned secret and refuses everything else', () => {
    expect(verifyDeviceSecret('correct horse', hash)).toBe(true);
    expect(deviceAuthVerdict(hash, 'correct horse')).toBe('ok');
    expect(deviceAuthVerdict(hash, 'wrong')).toBe('bad-secret');
    expect(deviceAuthVerdict(hash, undefined)).toBe('missing-secret');
    expect(deviceAuthVerdict(null, 'correct horse')).toBe('unprovisioned');
    expect(deviceAuthVerdict('not-hex', 'correct horse')).toBe('bad-secret');
  });
});

describe('directIpAllowed', () => {
  it('matches exact addresses, reading IPv4-mapped IPv6 as IPv4', () => {
    const env = { DEVICE_AUTH_DIRECT_IP_ALLOWLIST: '10.0.0.5, 192.168.1.9' };
    expect(directIpAllowed('10.0.0.5', env)).toBe(true);
    expect(directIpAllowed('::ffff:192.168.1.9', env)).toBe(true);
    expect(directIpAllowed('203.0.113.7', env)).toBe(false);
    expect(directIpAllowed(undefined, env)).toBe(false);
    expect(directIpAllowed('10.0.0.5', {})).toBe(false);
  });
});

const record = (deviceAuth?: string): ForwardRecord => ({
  identifier: '869000000000555',
  fingerprint: 'v2:test',
  traccarPositionId: null,
  traccarDeviceId: 42,
  deviceAuth,
  position: {
    timestamp: new Date('2026-12-25T00:00:00Z'), latitude: 24.7, longitude: 46.7,
    altitude: 0, heading: 0, satellites: 9, speedKmh: 0, gpsValid: true, attributes: {},
  },
});

function build(authSecretHash: string | null) {
  const device = {
    id: 'device-1', imei: '869000000000555', vehicleId: 'vehicle-1', enabled: true,
    route: 'gateway', protocol: 'gt06', traccarDeviceId: 42, traccarUniqueId: '869000000000555',
    authSecretHash,
  };
  const recorded: Array<{ reason: string }> = [];
  const ingest = new ForwardIngest(
    { findByIdentifier: async () => device, rememberTraccarId: async () => 'ok', touch: async () => undefined } as never,
    { saveBatch: async (groups: Array<{ records: unknown[] }>) => groups.map((g) => ({ inserted: g.records.length, receipts: g.records.length })) } as never,
    { update: async () => null } as never,
    { vehicleUpdated: async () => undefined } as never,
    { process: async () => undefined } as never,
    { isActive: async () => ({ active: true, reason: null }) } as never,
    { record: async (entries: Array<{ reason: string }>) => { recorded.push(...entries); } } as never,
  );
  return { ingest, recorded };
}

describe('ForwardIngest device auth', () => {
  const original = process.env.REQUIRE_DEVICE_AUTH;
  afterEach(() => {
    if (original === undefined) delete process.env.REQUIRE_DEVICE_AUTH;
    else process.env.REQUIRE_DEVICE_AUTH = original;
  });

  it('off (default): an unprovisioned device reporting without a secret is stored as before', async () => {
    delete process.env.REQUIRE_DEVICE_AUTH;
    const { ingest } = build(null);
    expect((await ingest.ingest([record()])).stored).toBe(1);
  });

  it('audit: a failing record is accepted and counted', async () => {
    process.env.REQUIRE_DEVICE_AUTH = 'audit';
    const { ingest } = build(null);
    expect((await ingest.ingest([record()])).stored).toBe(1);
    expect(ingest.metrics().deviceAuth).toEqual({ mode: 'audit', auditFailures: 1 });
  });

  it('enforce: wrong or missing secret is refused and dead-lettered; the right one is stored', async () => {
    process.env.REQUIRE_DEVICE_AUTH = '1';
    const { ingest, recorded } = build(hashDeviceSecret('s3cret'));
    const bad = await ingest.ingest([record('nope'), record()]);
    expect(bad.stored).toBe(0);
    expect(bad.rejected).toEqual([{ identifier: '869000000000555', reason: 'device-auth', records: 2 }]);
    expect(recorded.map((r) => r.reason)).toEqual(['device-auth', 'device-auth']);
    expect((await ingest.ingest([record('s3cret')])).stored).toBe(1);
  });

  it('enforce: an unprovisioned device is refused, not silently trusted', async () => {
    process.env.REQUIRE_DEVICE_AUTH = '1';
    const { ingest } = build(null);
    const outcome = await ingest.ingest([record('anything')]);
    expect(outcome.stored).toBe(0);
    expect(outcome.rejected[0].reason).toBe('device-auth');
  });
});
