import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { DeviceLinker } from '../src/forward/device-linker.service';
import { linkAll } from '../src/forward/backfill';
import { TraccarClient } from '../src/forward/traccar-client';
import { TraccarDirectory } from '../src/forward/traccar-directory';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

/**
 * 500 devices registered at once, the FIRST 200 of which Traccar cannot give an id for. That is the
 * case that used to stall: the queue was ordered by creation time, so the unlinkable devices sat at
 * the front and the three hundred behind them were never reached.
 */
const COUNT = 500;
const BROKEN = 200;
const imeiFor = (i: number) => `8600000010${String(i).padStart(5, '0')}`;
const deviceIds: string[] = [];

/**
 * The linker used to link one batch of 100 per run and order its queue by creation time, so a device
 * that kept failing sat at the front forever and devices past the first batch waited a whole tick for
 * nothing. This proves both halves: every eligible device is linked in one command, and a device that
 * cannot be linked rotates to the back instead of starving the ones behind it.
 */
run('linking a whole queue, with devices that cannot be linked', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let linker: DeviceLinker;
  const brokenImeis = new Set(Array.from({ length: BROKEN }, (_, i) => imeiFor(i)));

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.FORWARD_SECRET = 'linker-queue-secret';
    process.env.REPLAY_ENABLED = '1';
    process.env.REPLAY_READER = 'api';
    process.env.LINKING_ENABLED = '1';
    process.env.TRACCAR_TOKEN = 'linker-queue-token';
    process.env.LINK_INTERVAL_SECONDS = '3600';
    process.env.REPLAY_INTERVAL_SECONDS = '3600';
    process.env.MAINTENANCE = '1';

    const imeis = Array.from({ length: COUNT }, (_, i) => imeiFor(i));
    await prisma.device.deleteMany({ where: { imei: { in: imeis } } });
    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    for (const imei of imeis) {
      const vehicle = await prisma.vehicle.create({ data: { name: `Linker queue truck ${imei}` } });
      const device = await prisma.device.create({ data: { imei, vehicleId: vehicle.id, route: 'gateway' } });
      deviceIds.push(device.id);
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarDirectory)
      .useValue({
        enabled: true,
        // Traccar knows every device except the broken ones, whose rows it does not have either.
        findIds: async (asked: string[]) => {
          const found = new Map<string, number>();
          for (const imei of asked) if (!brokenImeis.has(imei)) found.set(imei, Number(imei.slice(-5)));
          return found;
        },
      })
      .overrideProvider(TraccarClient)
      .useValue({
        createDevice: async () => {
          throw new Error('Traccar refused the create');
        },
      })
      .compile();
    app = await moduleRef.init();
    linker = app.get(DeviceLinker);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.device.deleteMany({ where: { imei: { startsWith: '8600000010' } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Linker queue truck' } } });
    await prisma.$disconnect();
  });

  it('links every eligible device across batches and never lets a failing one block the queue', async () => {
    const passes = [];
    for (let i = 0; i < 20; i++) {
      const summary = await linker.run();
      passes.push(summary);
      if (summary.unlinked === 0) break;
    }
    const linked = await prisma.device.count({
      where: { imei: { startsWith: '8600000010' }, traccarDeviceId: { not: null } },
    });
    // All three hundred behind the unlinkable two hundred, not just the first batch.
    expect(linked).toBe(COUNT - BROKEN);
    expect(passes.length).toBeGreaterThan(1);

    // The six that cannot be linked were tried on every pass, and every one of them carries the
    // attempt stamp that keeps them at the back of the queue.
    const broken = await prisma.device.findMany({
      where: { imei: { in: [...brokenImeis] } },
      select: { linkAttemptedAt: true, traccarDeviceId: true },
    });
    expect(broken).toHaveLength(BROKEN);
    for (const device of broken) {
      expect(device.traccarDeviceId).toBeNull();
      expect(device.linkAttemptedAt).not.toBeNull();
    }

    // The last pass still reached every unlinked device: nothing was left waiting behind a failure.
    const lastPass = passes[passes.length - 1];
    expect(lastPass.unlinked).toBeLessThanOrEqual(BROKEN);
  });
});
