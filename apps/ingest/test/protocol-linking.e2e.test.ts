import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@awcit/db';
import { createTestPrisma } from './support/test-database';
import { DeviceLinker } from '../src/forward/device-linker.service';
import { DeviceRepo } from '../src/persistence/device-repo.service';
import { ProtocolStatus } from '../src/persistence/protocol-status.service';

const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869500000000079';
const repoRoot = path.resolve(__dirname, '../../..');

/**
 * The real linker, against a Traccar that only counts what it is asked to create.
 *
 * Linking is a write to another system, and it is the one path where a switched-off protocol could
 * still leave a mark outside our database. The device is created in Traccar exactly once - when the
 * protocol is active - and never while it is suspended or while the deployment has no row for it.
 */
run('device linking follows the operational switch', () => {
  const prisma: PrismaClient = createTestPrisma();
  let deviceId = '';
  const creates: string[] = [];

  const linkerWith = (status: ProtocolStatus): DeviceLinker => {
    process.env.LINKING_ENABLED = '1';
    process.env.TRACCAR_TOKEN = 'test-token';
    const client = {
      async createDevice(imei: string): Promise<number> {
        creates.push(imei);
        return 970001;
      },
    };
    // The directory is asked first: an empty answer means "Traccar does not have it", which is the
    // case that leads to a create.
    const directory = { enabled: true, async findIds() { return new Map<string, number>(); } };
    return new DeviceLinker(
      new DeviceRepo(prisma as never, { mark: () => undefined } as never),
      client as never,
      directory as never,
      status,
    );
  };

  const active = { async isActive() { return { active: true, reason: null }; } } as unknown as ProtocolStatus;
  const suspended = { async isActive() { return { active: false, reason: 'switched off' }; } } as unknown as ProtocolStatus;

  const reset = async (): Promise<void> => {
    await prisma.device.update({
      where: { id: deviceId },
      data: { traccarDeviceId: null, traccarUniqueId: null, linkAttemptedAt: null },
    });
  };

  beforeAll(async () => {
    const existing = await prisma.device.findUnique({ where: { imei: IMEI } });
    if (existing) {
      await prisma.position.deleteMany({ where: { deviceId: existing.id } });
      await prisma.device.delete({ where: { imei: IMEI } });
    }
    const device = await prisma.device.create({ data: { imei: IMEI, route: 'gateway', protocol: 'gt06', traccarDeviceId: null } });
    deviceId = device.id;
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
  });

  afterAll(async () => {
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active', statusReason: null } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.$disconnect();
  });

  it('creates nothing while the protocol is suspended, and creates it once when it is active', async () => {
    await reset();
    creates.length = 0;

    const suspendedRun = await linkerWith(suspended).run();
    expect(creates).toEqual([]);
    expect(suspendedRun.deferred).toBeGreaterThanOrEqual(0);

    // No row at all: the device is not even offered to the linker, so nothing can be created.
    await prisma.protocol.delete({ where: { id: 'gt06' } });
    await reset();
    const missingRun = await linkerWith(active).run();
    expect(creates).toEqual([]);
    expect(missingRun.unlinked).toBe(0);

    // Provisioned again by the release's own projection, then switched on: created exactly once.
    execFileSync(
      process.execPath,
      [path.join(repoRoot, 'scripts/db/sync-protocols.mjs'), '--db', process.env.DATABASE_URL!, '--apply'],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    await prisma.protocol.update({ where: { id: 'gt06' }, data: { operationalStatus: 'active' } });
    await reset();
    const activeRun = await linkerWith(active).run();
    expect(creates).toEqual([IMEI]);
    expect(activeRun.created).toBe(1);

    // And a second run does not create it again: it now has an id.
    const again = await linkerWith(active).run();
    expect(creates).toEqual([IMEI]);
    expect(again.created).toBe(0);
  });
});
