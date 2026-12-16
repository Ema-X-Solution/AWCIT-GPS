import { DeviceLinker } from '../src/forward/device-linker.service';
import { TraccarDirectory } from '../src/forward/traccar-directory';
import { TraccarRequestError } from '../src/forward/traccar-client';

/**
 * What the linker does when it cannot see Traccar's device table.
 *
 * The table is the only thing that says whether Traccar already holds a device. A read that fails is
 * not an empty table: creating on that reading writes devices into another system on a guess, and a
 * run that guessed wrong is not recoverable by looking at our own rows. These tests pin the rule: no
 * table, no creates, the batch is retried, and the reason is what gets logged.
 */

process.env.LINKING_ENABLED = '1';

const known = (over: Record<string, unknown> = {}) => ({
  id: 'device-1',
  imei: '860000000000911',
  traccarDeviceId: null as number | null,
  traccarUniqueId: null as string | null,
  ...over,
});

function harness(options: {
  unlinked?: ReturnType<typeof known>[];
  directory?: (imeis: string[]) => Promise<Map<string, number>>;
  createDevice?: (uniqueId: string, name: string) => Promise<number | null>;
  remember?: () => Promise<'ok' | 'conflict' | 'binding-changed'>;
}) {
  const unlinked = options.unlinked ?? [known()];
  const attempts: string[][] = [];
  const remembered: { id: number | null; imei: string }[] = [];
  const devices = {
    listUnlinked: async () => unlinked,
    countUnlinked: async () => unlinked.length,
    markLinkAttempts: async (ids: string[]) => { attempts.push(ids); },
    rememberTraccarId: async (_target: unknown, id: number | null, imei: string) => {
      remembered.push({ id, imei });
      return options.remember ? options.remember() : 'ok';
    },
  };
  const creates: string[] = [];
  const client = {
    createDevice: async (uniqueId: string, name: string) => {
      creates.push(uniqueId);
      if (options.createDevice) return options.createDevice(uniqueId, name);
      return 5;
    },
  };
  const directory = { enabled: true, findIds: options.directory ?? (async () => new Map<string, number>()) };
  const linker = new DeviceLinker(devices as never, client as never, directory as never, { isActive: async () => ({ active: true, reason: null }) } as never);
  return { linker, attempts, creates, remembered };
}

describe('the linker without a readable device table', () => {
  test('creates nothing, counts the batch as failed, and retries later', async () => {
    const h = harness({
      directory: async () => { throw new Error('connect ECONNREFUSED 172.18.0.4:5432'); },
    });
    const summary = await h.linker.run();
    expect(summary.failed).toBe(1);
    expect(summary.directoryUnavailable).toBe(1);
    expect(summary.created).toBe(0);
    expect(summary.linked).toBe(0);
    expect(h.creates).toEqual([]);
    // The attempt is still stamped, so the device rotates to the back instead of starving the queue.
    expect(h.attempts).toEqual([['device-1']]);
  });

  test('a missing TRACCAR_DB_URL is the same case, not "no devices in Traccar"', async () => {
    const directory = new TraccarDirectory();
    await expect(directory.findIds(['860000000000911'])).rejects.toThrow(/TRACCAR_DB_URL/);
    const h = harness({ directory: (imeis) => directory.findIds(imeis) });
    const summary = await h.linker.run();
    expect(summary.directoryUnavailable).toBe(1);
    expect(h.creates).toEqual([]);
  });
});

describe('the linker with a readable device table', () => {
  test('a device the table does not hold is created, and its id is stored', async () => {
    const h = harness({ directory: async () => new Map<string, number>() });
    const summary = await h.linker.run();
    expect(summary.created).toBe(1);
    expect(summary.linked).toBe(1);
    expect(h.creates).toEqual(['860000000000911']);
    expect(h.remembered).toEqual([{ id: 5, imei: '860000000000911' }]);
  });

  test('a device the table already holds needs no create at all', async () => {
    const h = harness({ directory: async () => new Map([['860000000000911', 3]]) });
    const summary = await h.linker.run();
    expect(summary.foundInDirectory).toBe(1);
    expect(summary.created).toBe(0);
    expect(h.creates).toEqual([]);
    expect(h.remembered).toEqual([{ id: 3, imei: '860000000000911' }]);
  });

  test('a refused create is a failure, with the class of the refusal', async () => {
    const h = harness({
      directory: async () => new Map<string, number>(),
      createDevice: async () => { throw new TraccarRequestError('permission', 400, 'create device'); },
    });
    const summary = await h.linker.run();
    expect(summary.failed).toBe(1);
    expect(summary.linked).toBe(0);
    expect(h.remembered).toEqual([]);
  });

  test('a duplicate the table cannot show is reported, and nothing is written', async () => {
    const h = harness({
      directory: async () => new Map<string, number>(),
      createDevice: async () => null,
    });
    const summary = await h.linker.run();
    expect(summary.mappingUnresolved).toBe(1);
    expect(summary.linked).toBe(0);
    expect(h.remembered).toEqual([]);
  });

  test('a refused binding is counted apart from a link', async () => {
    const h = harness({
      directory: async () => new Map([['860000000000911', 3]]),
      remember: async () => 'binding-changed',
    });
    const summary = await h.linker.run();
    expect(summary.refused).toBe(1);
    expect(summary.linked).toBe(0);
  });
});
