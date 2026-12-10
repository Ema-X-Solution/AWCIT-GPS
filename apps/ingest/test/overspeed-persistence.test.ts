import { PrismaClient } from '@awcit/db';
import { NormalizedPosition } from '@awcit/core';
import { PrismaService } from '../src/persistence/prisma.service';
import { AlertPublisher } from '../src/processing/alert-publisher.service';
import { TripStore } from '../src/processing/trip-store.service';
import { VehicleProcessor } from '../src/processing/vehicle-processor.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** One reading as the adapters hand it to the rules. */
function reading(at: Date, speedKmh: number): NormalizedPosition {
  return {
    timestamp: at, latitude: 31.2, longitude: 29.9, altitude: 0, heading: 0,
    satellites: 9, speedKmh, gpsValid: true, attributes: {},
  };
}

/** A processor with its own connections, standing in for a restarted ingest instance. */
function instance(): { processor: VehicleProcessor; prisma: PrismaService } {
  const prisma = new PrismaService();
  return {
    processor: new VehicleProcessor(prisma, new TripStore(prisma), new AlertPublisher(prisma)),
    prisma,
  };
}

run('overspeed episode state', () => {
  const prisma = new PrismaClient();
  let vehicleId = '';

  beforeAll(async () => {
    const vehicle = await prisma.vehicle.create({
      data: { name: `overspeed-${Date.now()}`, speedLimitKmh: 90, minMoveSpeedKmh: 6 },
    });
    vehicleId = vehicle.id;
  });

  afterAll(async () => {
    if (vehicleId) await prisma.vehicle.delete({ where: { id: vehicleId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it('keeps the episode across a restart instead of alerting twice', async () => {
    const t0 = Date.now() - 120_000;

    // First batch: over the limit, but not for long enough yet. Nothing is alerted.
    const first = instance();
    await first.processor.process(vehicleId, [reading(new Date(t0), 120)]);
    await first.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId, type: 'overspeed' } })).toBe(0);
    const stored = await prisma.overspeedState.findUnique({ where: { vehicleId } });
    expect(stored?.alerted).toBe(false);
    expect(stored?.overSince?.getTime()).toBe(t0);

    // A brand-new processor (a restart) sees the same episode and raises the alert once.
    const second = instance();
    // TEMP DIAGNOSTIC
    console.log('DBG before-second', JSON.stringify({
      now: Date.now(), t0, ts: t0 + 40_000, ageMs: Date.now() - (t0 + 40_000),
      state: await second.prisma.overspeedState.findUnique({ where: { vehicleId } }),
      trips: await second.prisma.trip.findMany({ where: { vehicleId }, select: { startedAt: true, lastMovingAt: true, endedAt: true } }),
    }));
    await second.processor.process(vehicleId, [reading(new Date(t0 + 40_000), 120)]);
    console.log('DBG after-second', JSON.stringify({
      alerts: await prisma.alert.count({ where: { vehicleId } }),
      state: await prisma.overspeedState.findUnique({ where: { vehicleId } }),
    }));
    await second.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId, type: 'overspeed' } })).toBe(1);

    // And a third instance does not raise it again.
    const third = instance();
    await third.processor.process(vehicleId, [reading(new Date(t0 + 60_000), 125)]);
    await third.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId, type: 'overspeed' } })).toBe(1);
    expect((await prisma.overspeedState.findUnique({ where: { vehicleId } }))?.alerted).toBe(true);
  });

  it('clears the episode when the vehicle drops back under the limit', async () => {
    const t = Date.now() - 30_000;
    const p = instance();
    await p.processor.process(vehicleId, [reading(new Date(t), 60)]);
    await p.prisma.$disconnect();
    const stored = await prisma.overspeedState.findUnique({ where: { vehicleId } });
    expect(stored?.overSince).toBeNull();
    expect(stored?.alerted).toBe(false);
  });
});
