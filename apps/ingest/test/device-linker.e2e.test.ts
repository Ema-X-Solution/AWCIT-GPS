import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { DeviceLinker } from '../src/forward/device-linker.service';
import { TraccarClient } from '../src/forward/traccar-client';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const LINKED = '860000000000801';
const ALREADY_THERE = '860000000000802';
const FAILING = '860000000000803';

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
  const failures = new Set<string>();

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = 'link-test-secret';
    process.env.REPLAY_ENABLED = '1';
    process.env.TRACCAR_TOKEN = 'link-test-token';
    process.env.LINK_INTERVAL_SECONDS = '3600';

    const ids = (await prisma.device.findMany({ where: { imei: { in: [LINKED, ALREADY_THERE, FAILING] } }, select: { id: true } })).map((d) => d.id);
    await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
    await prisma.device.deleteMany({ where: { imei: { in: [LINKED, ALREADY_THERE, FAILING] } } });
    const vehicle = await prisma.vehicle.create({ data: { name: 'Linker truck' } });
    for (const imei of [LINKED, ALREADY_THERE, FAILING]) {
      await prisma.device.create({ data: { imei, vehicleId: vehicle.id } });
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarClient)
      .useValue({
        createDevice: async (uniqueId: string, name: string) => {
          if (failures.has(uniqueId)) throw new Error('Traccar is down');
          // Traccar answers 400 for an IMEI it already holds, which the client turns into null.
          if (uniqueId === ALREADY_THERE) return null;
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
    const ids = (await prisma.device.findMany({ where: { imei: { in: [LINKED, ALREADY_THERE, FAILING] } }, select: { id: true } })).map((d) => d.id);
    await prisma.position.deleteMany({ where: { deviceId: { in: ids } } });
    await prisma.device.deleteMany({ where: { imei: { in: [LINKED, ALREADY_THERE, FAILING] } } });
    await prisma.vehicle.deleteMany({ where: { name: 'Linker truck' } });
    await prisma.$disconnect();
  });

  it('gives an unlinked device a Traccar id and stores it', async () => {
    const summary = await linker.run();
    expect(summary.linked).toBeGreaterThanOrEqual(1);
    const device = await prisma.device.findUnique({ where: { imei: LINKED } });
    expect(device?.traccarDeviceId).toBeGreaterThan(0);
  });

  it('does not create a second Traccar device for an IMEI Traccar already knows', async () => {
    const before = created.filter((c) => c.uniqueId === ALREADY_THERE).length;
    const summary = await linker.run();
    expect(summary.alreadyKnown).toBeGreaterThanOrEqual(1);
    expect(created.filter((c) => c.uniqueId === ALREADY_THERE).length).toBe(before);
    const device = await prisma.device.findUnique({ where: { imei: ALREADY_THERE } });
    // No id learned from the duplicate, and none invented: the forward path fills it in on the first
    // position the device sends.
    expect(device?.traccarDeviceId).toBeNull();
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
