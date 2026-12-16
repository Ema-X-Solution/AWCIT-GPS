import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { DeviceLinker } from '../src/forward/device-linker.service';
import { TraccarClient } from '../src/forward/traccar-client';
import { TraccarDirectory } from '../src/forward/traccar-directory';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const LINKED = '860000000000801';
const ALREADY_THERE = '860000000000802';
const FAILING = '860000000000803';
const IN_DIRECTORY = '860000000000804';

/**
 * A device must have a Traccar id before it ever reports, or a position that arrives while our API is
 * down sits in Traccar unrecoverable. These tests drive the linker with a stand-in Traccar, so they
 * prove the decision logic; the acceptance run proves it against the real thing.
 */
run('linking devices to Traccar at registration', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let linker: DeviceLinker;
  const created: Array<{ uniqueId: string; name: string }> = [];
  const createAttempts = new Set<string>();
  const failures = new Set<string>();

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = 'link-test-secret';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    process.env.LINKING_ENABLED = '1';
    process.env.TRACCAR_TOKEN = 'link-test-token';
    process.env.LINK_INTERVAL_SECONDS = '3600';

    const ids = (await prisma.device.findMany({ where: { imei: { in: [LINKED, ALREADY_THERE, FAILING, IN_DIRECTORY] } }, select: { id: true } })).map((d) => d.id);
    await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
    await prisma.device.deleteMany({ where: { imei: { in: [LINKED, ALREADY_THERE, FAILING, IN_DIRECTORY] } } });
    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    for (const imei of [LINKED, ALREADY_THERE, FAILING, IN_DIRECTORY]) {
      const vehicle = await prisma.vehicle.create({ data: { name: `Linker truck ${imei}` } });
      await prisma.device.create({ data: { imei, vehicleId: vehicle.id, route: 'gateway' } });
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarDirectory)
      .useValue({
        enabled: true,
        // What Traccar's own tc_devices row would say: this device is already there under id 777.
        // ALREADY_THERE is deliberately absent here, so its create answers 400 and the linker has to
        // come back for the row a second time - the branch that used to give up and wait for a report.
        findIds: async (imeis: string[]) => {
          const found = new Map<string, number>();
          for (const imei of imeis) {
            if (imei === IN_DIRECTORY) found.set(imei, 777);
            if (imei === ALREADY_THERE && createAttempts.has(imei)) found.set(imei, 888);
          }
          return found;
        },
      })
      .overrideProvider(TraccarClient)
      .useValue({
        createDevice: async (uniqueId: string, name: string) => {
          if (failures.has(uniqueId)) throw new Error('Traccar is down');
          // Traccar answers 400 for an IMEI it already holds, which the client turns into null.
          if (uniqueId === ALREADY_THERE) {
            createAttempts.add(uniqueId);
            return null;
          }
          created.push({ uniqueId, name });
          return 1000 + created.length;
        },
        positions: async () => [],
      })
      .compile();
    app = await moduleRef.init();
    linker = app.get(DeviceLinker);
  });

  afterAll(async () => {
    await app?.close();
    const ids = (await prisma.device.findMany({ where: { imei: { in: [LINKED, ALREADY_THERE, FAILING, IN_DIRECTORY] } }, select: { id: true } })).map((d) => d.id);
    await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
    await prisma.device.deleteMany({ where: { imei: { in: [LINKED, ALREADY_THERE, FAILING, IN_DIRECTORY] } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Linker truck' } } });
    await prisma.$disconnect();
  });

  it('gives an unlinked device a Traccar id and stores it', async () => {
    const summary = await linker.run();
    expect(summary.linked).toBeGreaterThanOrEqual(1);
    const device = await prisma.device.findUnique({ where: { imei: LINKED } });
    expect(device?.traccarDeviceId).toBeGreaterThan(0);
  });

  it('takes the id from Traccar\'s device table without creating anything', async () => {
    // The case that matters: the device reported while our API was down, so it has no id on our side
    // but Traccar has known it all along.
    // Put it back to the state that matters: no id on our side, but Traccar holds the row.
    await prisma.device.update({ where: { imei: IN_DIRECTORY }, data: { traccarDeviceId: null } });
    const before = created.length;
    const summary = await linker.run();
    expect(summary.foundInDirectory).toBeGreaterThanOrEqual(1);
    expect(created.length).toBe(before);
    const device = await prisma.device.findUnique({ where: { imei: IN_DIRECTORY } });
    expect(device?.traccarDeviceId).toBe(777);
  });

  it('reads the id back when the create says Traccar already holds the IMEI', async () => {
    // The device reported while our API was down, so Traccar has it and we do not. A create answers
    // 400; the linker must come back for the row instead of waiting for the device to report again.
    await prisma.device.update({ where: { imei: ALREADY_THERE }, data: { traccarDeviceId: null } });
    const before = created.filter((c) => c.uniqueId === ALREADY_THERE).length;
    const summary = await linker.run();
    expect(summary.mappingUnresolved).toBe(0);
    expect(created.filter((c) => c.uniqueId === ALREADY_THERE).length).toBe(before);
    const device = await prisma.device.findUnique({ where: { imei: ALREADY_THERE } });
    expect(device?.traccarDeviceId).toBe(888);
  });

  it('retries a device whose create failed instead of giving up on it', async () => {
    // An earlier run may have linked it; the point of this test is the retry, so start unlinked.
    await prisma.device.update({ where: { imei: FAILING }, data: { traccarDeviceId: null } });
    failures.add(FAILING);
    await linker.run();
    expect((await prisma.device.findUnique({ where: { imei: FAILING } }))?.traccarDeviceId).toBeNull();
    failures.delete(FAILING);
    await linker.run();
    expect((await prisma.device.findUnique({ where: { imei: FAILING } }))?.traccarDeviceId).not.toBeNull();
  });

  it('leaves an already linked device alone', async () => {
    const before = created.length;
    await linker.run();
    expect(created.length).toBe(before);
  });
});
