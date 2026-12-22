import { TraccarClient, TraccarRequestError, classifyTraccarFailure, isDuplicateIdentifier } from '../src/forward/traccar-client';
import { forwardConfig } from '../src/forward/forward.config';

/**
 * A failed Traccar call has to be classified, not guessed.
 *
 * Traccar answers 400 for a duplicate identifier, for a validation error, for an administrator-only
 * call and for a token it cannot verify. Reading every 400 as "the device is already there" is what
 * made a permission problem look like a device Traccar secretly held, and it is the bug these tests
 * pin down. The response body carries a Java stack trace and is never kept.
 */

const DUPLICATE =
  'org.traccar.storage.StorageException: org.postgresql.util.PSQLException: ERROR: duplicate key value ' +
  'violates unique constraint "tc_devices_uniqueid_key"\n  Detail: Key (uniqueid)=(869000000000555) already exists.';

const LIMIT_OR_PERMISSION = 'java.lang.SecurityException: Write access denied\n\tat org.traccar.api.security.PermissionsService.checkEdit(PermissionsService.java:133)';

const BAD_TOKEN = 'java.lang.ArrayIndexOutOfBoundsException: arraycopy: source index -97 out of bounds for byte[6]\n\tat org.traccar.api.signature.CryptoManager.verify(CryptoManager.java:52)';

const config = (over: Partial<ReturnType<typeof forwardConfig>> = {}) => ({
  ...forwardConfig({ TRACCAR_TOKEN: 'test-token' }),
  ...over,
});

function withFetch(handler: (url: string, init?: RequestInit) => Response) {
  const original = global.fetch;
  const calls: { url: string; init?: RequestInit }[] = [];
  global.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  }) as typeof fetch;
  return { calls, restore: () => { global.fetch = original; } };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const text = (status: number, body: string) => new Response(body, { status });

describe('classifying what Traccar answered', () => {
  test('a duplicate identifier is the only 400 that is not an error', () => {
    expect(isDuplicateIdentifier(400, DUPLICATE)).toBe(true);
    expect(isDuplicateIdentifier(400, LIMIT_OR_PERMISSION)).toBe(false);
    expect(isDuplicateIdentifier(500, DUPLICATE)).toBe(false);
  });

  test('a violation of a different unique constraint is a failure, not an existing device', () => {
    // Same table, same kind of error, different column: this must never be read as "already there".
    const otherConstraint =
      'org.traccar.storage.StorageException: org.postgresql.util.PSQLException: ERROR: duplicate key value ' +
      'violates unique constraint "tc_devices_name_key"\n  Detail: Key (name)=(fleet-1) already exists.';
    expect(isDuplicateIdentifier(400, otherConstraint)).toBe(false);
    // And a name that merely contains the constraint name, without the quoting, does not match either.
    const lookalike = 'ERROR: duplicate key value violates unique constraint tc_devices_uniqueid_key_old';
    expect(isDuplicateIdentifier(400, lookalike)).toBe(false);
    const unrelated = 'ERROR: duplicate key value violates unique constraint "tc_users_email_key"';
    expect(isDuplicateIdentifier(400, unrelated)).toBe(false);
  });

  test('permission, auth and validation are told apart', () => {
    expect(classifyTraccarFailure(401, '')).toBe('auth');
    expect(classifyTraccarFailure(403, '')).toBe('permission');
    expect(classifyTraccarFailure(400, 'java.lang.SecurityException: Administrator access required')).toBe('permission');
    expect(classifyTraccarFailure(400, LIMIT_OR_PERMISSION)).toBe('permission');
    expect(classifyTraccarFailure(400, BAD_TOKEN)).toBe('auth');
    expect(classifyTraccarFailure(400, 'Invalid device identifier (through reference chain)')).toBe('invalid');
    expect(classifyTraccarFailure(400, 'something nobody predicted')).toBe('unknown');
  });
});

describe('createDevice', () => {
  test('a created device returns its id', async () => {
    const f = withFetch(() => json(200, { id: 42 }));
    try {
      const client = new TraccarClient(config());
      await expect(client.createDevice('860000000000911', '860000000000911')).resolves.toBe(42);
    } finally {
      f.restore();
    }
  });

  test('a configured group travels with the create, so the commands account reaches the device at once', async () => {
    const f = withFetch(() => json(200, { id: 42 }));
    try {
      const client = new TraccarClient(config({ traccarDeviceGroupId: 7 }));
      await client.createDevice('860000000000911', '860000000000911');
      expect(JSON.parse(String(f.calls[0].init?.body))).toEqual({
        name: '860000000000911',
        uniqueId: '860000000000911',
        groupId: 7,
      });
    } finally {
      f.restore();
    }
  });

  test('with no group configured the create is exactly what it was', async () => {
    const f = withFetch(() => json(200, { id: 42 }));
    try {
      const client = new TraccarClient(config({ traccarDeviceGroupId: 0 }));
      await client.createDevice('860000000000911', '860000000000911');
      expect(JSON.parse(String(f.calls[0].init?.body))).toEqual({
        name: '860000000000911',
        uniqueId: '860000000000911',
      });
    } finally {
      f.restore();
    }
  });

  test('a duplicate identifier returns null, so the caller reads the id from the table', async () => {
    const f = withFetch(() => text(400, DUPLICATE));
    try {
      const client = new TraccarClient(config());
      await expect(client.createDevice('860000000000911', '860000000000911')).resolves.toBeNull();
    } finally {
      f.restore();
    }
  });

  test('a permission refusal throws, and the message carries no part of the response', async () => {
    const f = withFetch(() => text(400, LIMIT_OR_PERMISSION));
    try {
      const client = new TraccarClient(config());
      const err = await client.createDevice('860000000000911', '860000000000911').catch((e) => e);
      expect(err).toBeInstanceOf(TraccarRequestError);
      expect(err.reason).toBe('permission');
      expect(err.status).toBe(400);
      expect(err.message).not.toMatch(/SecurityException|PermissionsService|checkEdit/);
    } finally {
      f.restore();
    }
  });

  test('a token Traccar cannot verify is an auth failure, not a duplicate', async () => {
    const f = withFetch(() => text(400, BAD_TOKEN));
    try {
      const client = new TraccarClient(config());
      const err = await client.createDevice('860000000000911', '860000000000911').catch((e) => e);
      expect(err.reason).toBe('auth');
    } finally {
      f.restore();
    }
  });

  test('an unrecognised failure is unknown and throws: it is never read as "already there"', async () => {
    const f = withFetch(() => text(400, 'java.lang.IllegalStateException: nothing anyone expected'));
    try {
      const client = new TraccarClient(config());
      const err = await client.createDevice('860000000000911', '860000000000911').catch((e) => e);
      expect(err).toBeInstanceOf(TraccarRequestError);
      expect(err.reason).toBe('unknown');
    } finally {
      f.restore();
    }
  });

  test('an exhausted device allowance is reported as device-limit when the allowance is configured', async () => {
    const f = withFetch((url, init) =>
      init?.method === 'POST'
        ? text(400, LIMIT_OR_PERMISSION)
        : json(200, [{ id: 1, uniqueId: 'a' }, { id: 2, uniqueId: 'b' }]));
    try {
      const client = new TraccarClient(config({ traccarDeviceLimit: 2 }));
      const err = await client.createDevice('860000000000911', '860000000000911').catch((e) => e);
      expect(err.reason).toBe('device-limit');
    } finally {
      f.restore();
    }
  });

  test('the same refusal is a permission failure when the allowance is not configured', async () => {
    const f = withFetch(() => text(400, LIMIT_OR_PERMISSION));
    try {
      const client = new TraccarClient(config());
      const err = await client.createDevice('860000000000911', '860000000000911').catch((e) => e);
      expect(err.reason).toBe('permission');
    } finally {
      f.restore();
    }
  });
});

describe('positions', () => {
  test('a device this account may not read throws instead of returning an empty list', async () => {
    const f = withFetch(() => text(400, LIMIT_OR_PERMISSION));
    try {
      const client = new TraccarClient(config());
      const err = await client.positions(2, new Date('2026-12-15T00:00:00Z'), new Date('2026-12-16T00:00:00Z')).catch((e) => e);
      expect(err).toBeInstanceOf(TraccarRequestError);
      expect(err.reason).toBe('permission');
    } finally {
      f.restore();
    }
  });

  test('the request carries the device id: without it Traccar answers an empty list', async () => {
    const f = withFetch(() => json(200, []));
    try {
      const client = new TraccarClient(config());
      await client.positions(7, new Date('2026-12-15T00:00:00Z'), new Date('2026-12-16T00:00:00Z'));
      expect(f.calls[0].url).toContain('deviceId=7');
    } finally {
      f.restore();
    }
  });
});

/**
 * A service account cannot read /api/devices without ?all=true.
 *
 * Traccar builds the account filter as `WHERE userid = ?` bound as an INTEGER, so the service-account
 * token (user id 9e18) overflows and the call fails with a 400 instead of returning the list. The
 * account list is what tells a full account apart from a broken one, so the read has to ask for every
 * device the account can see.
 */
describe('reading the account device list', () => {
  it('asks Traccar for every device the account can see', async () => {
    const stub = withFetch(() => json(200, [{ id: 7, uniqueId: '869000000000001' }]));
    try {
      const client = new TraccarClient(config());
      const devices = await client.devices();
      expect([...devices.entries()]).toEqual([[7, '869000000000001']]);
      expect(stub.calls.map((c) => c.url)).toEqual([expect.stringMatching(/\/api\/devices\?all=true$/)]);
    } finally {
      stub.restore();
    }
  });
});
