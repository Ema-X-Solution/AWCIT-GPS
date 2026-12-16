import { DeviceRepo, KnownDevice } from '../src/persistence/device-repo.service';
import { PrismaService } from '../src/persistence/prisma.service';

/**
 * Losing the binding race must not be reported as a win.
 *
 * `rememberTraccarId` writes conditionally on the exact state it read, so when two requests both see
 * an unbound device only one of them writes. The other one matches no row and has to read the row
 * back to say what happened - and that read is what these tests pin down. It used to compare only
 * `traccarDeviceId`, so a request that also wanted to store `traccarUniqueId` could find the winner's
 * matching id, get `'ok'` back, and walk away believing its identifier was written when the row held
 * a different one.
 */

type Fresh = { traccarDeviceId: number | null; traccarUniqueId: string | null } | null;

function repoWith(written: number, fresh: Fresh) {
  const calls: { op: string; args: unknown }[] = [];
  const prisma = {
    device: {
      updateMany: async (args: unknown) => {
        calls.push({ op: 'updateMany', args });
        return { count: written };
      },
      findUnique: async (args: unknown) => {
        calls.push({ op: 'findUnique', args });
        return fresh;
      },
    },
  } as unknown as PrismaService;
  return { repo: new DeviceRepo(prisma, { mark: () => undefined } as never), calls };
}

const unbound = (): KnownDevice => ({
  id: 'aadba4d5-6121-434d-b86d-740c7d9d7759',
  imei: '860000000000911',
  vehicleId: null,
  enabled: true,
  route: 'gateway',
  protocol: 'gt06',
  traccarDeviceId: null,
  traccarUniqueId: null,
});

describe('the read-back after losing the binding race', () => {
  test('the winner stored the same id next to a different identifier: refused, not ok', async () => {
    const device = unbound();
    const { repo } = repoWith(0, { traccarDeviceId: 7, traccarUniqueId: '860000000000999' });
    await expect(repo.rememberTraccarId(device, 7, '860000000000911')).resolves.toBe('binding-changed');
    // The caller keeps the state it had; nothing was claimed on its behalf.
    expect(device.traccarDeviceId).toBeNull();
    expect(device.traccarUniqueId).toBeNull();
  });

  test('the winner stored exactly what this request wanted: ok, and the caller adopts the row', async () => {
    const device = unbound();
    const { repo } = repoWith(0, { traccarDeviceId: 7, traccarUniqueId: '860000000000911' });
    await expect(repo.rememberTraccarId(device, 7, '860000000000911')).resolves.toBe('ok');
    expect(device.traccarDeviceId).toBe(7);
    expect(device.traccarUniqueId).toBe('860000000000911');
  });

  test('a request that only wanted the id is not refused because the winner also stored an identifier', async () => {
    const device = unbound();
    const { repo } = repoWith(0, { traccarDeviceId: 7, traccarUniqueId: '860000000000911' });
    await expect(repo.rememberTraccarId(device, 7)).resolves.toBe('ok');
    expect(device.traccarDeviceId).toBe(7);
    // The identifier the row carries is taken up as well, so the caller is not working from a stale view.
    expect(device.traccarUniqueId).toBe('860000000000911');
  });

  test('a request that only wanted the identifier is refused when the row holds another one', async () => {
    const device = { ...unbound(), traccarDeviceId: 7 };
    const { repo } = repoWith(0, { traccarDeviceId: 7, traccarUniqueId: '860000000000999' });
    await expect(repo.rememberTraccarId(device, null, '860000000000911')).resolves.toBe('binding-changed');
    expect(device.traccarUniqueId).toBeNull();
  });

  test('one side of the pairing changes while the other is being written', async () => {
    // The id was already right, so this request only wanted to store the identifier. Another writer
    // stored a different identifier in the same instant: the id it asked for is still there, and the
    // identifier it asked for is not.
    const device = { ...unbound(), traccarDeviceId: 7 };
    const { repo } = repoWith(0, { traccarDeviceId: 7, traccarUniqueId: '860000000000999' });
    await expect(repo.rememberTraccarId(device, 7, '860000000000911')).resolves.toBe('binding-changed');
    expect(device.traccarUniqueId).toBeNull();
  });

  test('the identifier was already right and another writer moved the id', async () => {
    const device = { ...unbound(), traccarUniqueId: '860000000000911' };
    const { repo } = repoWith(0, { traccarDeviceId: 9, traccarUniqueId: '860000000000911' });
    await expect(repo.rememberTraccarId(device, 7, '860000000000911')).resolves.toBe('binding-changed');
    expect(device.traccarDeviceId).toBeNull();
  });

  test('a row that is no longer there is refused rather than read as a success', async () => {
    const device = unbound();
    const { repo } = repoWith(0, null);
    await expect(repo.rememberTraccarId(device, 7, '860000000000911')).resolves.toBe('binding-changed');
  });

  test('the write is conditional on both columns it read', async () => {
    const device = { ...unbound(), traccarDeviceId: 3 };
    const { repo, calls } = repoWith(1, null);
    await expect(repo.rememberTraccarId(device, 3, '860000000000911')).resolves.toBe('ok');
    const where = (calls.find((c) => c.op === 'updateMany')?.args as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({ id: device.id, traccarDeviceId: 3, traccarUniqueId: null });
  });

  test('a first binding that lands keeps both halves in the caller and in the row', async () => {
    const device = unbound();
    const { repo, calls } = repoWith(1, null);
    await expect(repo.rememberTraccarId(device, 7, '860000000000911')).resolves.toBe('ok');
    const data = (calls.find((c) => c.op === 'updateMany')?.args as { data: Record<string, unknown> }).data;
    expect(data).toEqual({ traccarDeviceId: 7, traccarUniqueId: '860000000000911' });
    expect(device.traccarDeviceId).toBe(7);
    expect(device.traccarUniqueId).toBe('860000000000911');
  });
});
