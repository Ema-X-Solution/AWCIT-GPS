import { Test } from '@nestjs/testing';
import { INestApplicationContext } from '@nestjs/common';
import { createPrisma, PrismaClient } from '@awcit/db';
import { AppModule } from '../src/app.module';
import { DeviceLinker } from '../src/forward/device-linker.service';
import { DeviceRepo } from '../src/persistence/device-repo.service';
import { DeviceSeenNotifier } from '../src/persistence/device-seen-notifier.service';
import { PrismaService } from '../src/persistence/prisma.service';
import { TraccarClient } from '../src/forward/traccar-client';
import { TraccarDirectory } from '../src/forward/traccar-directory';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const OK_IMEI = '860000000000941';
const REFUSED_IMEI = '860000000000942';

/**
 * The linker's counters have to describe what happened, not what it tried.
 *
 * `rememberTraccarId` can refuse a write - another writer bound the device first, or bound it to a
 * different id - and a refusal is not a link. Counting it as one would report a device as linked
 * while its row still has no Traccar id, which is the number an operator would act on.
 */
run('the linker counts a refused binding as refused', () => {
  const prisma: PrismaClient = createPrisma();
  let app: INestApplicationContext;
  let linker: DeviceLinker;
  const refuse = new Set<string>([REFUSED_IMEI]);
  let realRepo: DeviceRepo;

  beforeAll(async () => {
    process.env.INGEST_PORT = '0';
    process.env.FORWARD_PORT = '0';
    process.env.LINKING_ENABLED = '1';
    process.env.REPLAY_ENABLED = '0';
    process.env.LINK_INTERVAL_SECONDS = '3600';

    for (const imei of [OK_IMEI, REFUSED_IMEI]) {
      const existing = await prisma.device.findUnique({ where: { imei } });
      if (existing) {
        await prisma.deviceIdentifier.deleteMany({ where: { deviceId: existing.id } });
        await prisma.device.delete({ where: { id: existing.id } });
      }
    }
    // One vehicle per device: a vehicle carries one device at a time (migration 0038).
    for (const imei of [OK_IMEI, REFUSED_IMEI]) {
      const vehicle = await prisma.vehicle.create({ data: { name: `Linker counter truck ${imei}` } });
      await prisma.device.create({ data: { imei, vehicleId: vehicle.id, route: 'gateway', protocol: 'gt06' } });
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TraccarDirectory)
      .useValue({ enabled: true, findIds: async (imeis: string[]) => new Map(imeis.map((imei, i) => [imei, 600 + i])) })
      .overrideProvider(TraccarClient)
      .useValue({ createDevice: async () => 999, positions: async () => [] })
      // Every call goes to the real repository, except the one device whose binding is refused.
      .overrideProvider(DeviceRepo)
      .useValue({
        listUnlinked: (...args: Parameters<DeviceRepo['listUnlinked']>) => realRepo.listUnlinked(...args),
        countUnlinked: () => realRepo.countUnlinked(),
        markLinkAttempts: (...args: Parameters<DeviceRepo['markLinkAttempts']>) => realRepo.markLinkAttempts(...args),
        findByIdentifier: (...args: Parameters<DeviceRepo['findByIdentifier']>) => realRepo.findByIdentifier(...args),
        rememberTraccarId: (...args: Parameters<DeviceRepo['rememberTraccarId']>) =>
          refuse.has(args[0].imei) ? Promise.resolve('conflict' as const) : realRepo.rememberTraccarId(...args),
      })
      .compile();
    app = await moduleRef.init();
    realRepo = new DeviceRepo(app.get(PrismaService), app.get(DeviceSeenNotifier));
    linker = app.get(DeviceLinker);
  });

  afterAll(async () => {
    await app?.close();
    await prisma.device.deleteMany({ where: { imei: { in: [OK_IMEI, REFUSED_IMEI] } } });
    await prisma.vehicle.deleteMany({ where: { name: { startsWith: 'Linker counter truck' } } });
    await prisma.$disconnect();
  });

  it('reports one link and one refusal, and only the linked device has an id', async () => {
    const summary = await linker.run();
    expect(summary.linked).toBe(1);
    expect(summary.refused).toBe(1);
    // The refused device is not in any of the "linked" buckets either.
    expect(summary.created + summary.foundInDirectory).toBe(1);

    const ok = await prisma.device.findUniqueOrThrow({ where: { imei: OK_IMEI } });
    const refused = await prisma.device.findUniqueOrThrow({ where: { imei: REFUSED_IMEI } });
    expect(ok.traccarDeviceId).not.toBeNull();
    expect(refused.traccarDeviceId).toBeNull();

    // The counters and the rows agree: linked is exactly the number of devices that now have an id.
    const bound = await prisma.device.count({ where: { imei: { in: [OK_IMEI, REFUSED_IMEI] }, traccarDeviceId: { not: null } } });
    expect(bound).toBe(summary.linked);
  });
});
