import { createTestPrisma } from './support/test-database';
import { NormalizedPosition } from '@awcit/core';
import { PrismaService } from '../src/persistence/prisma.service';
import { AlertPublisher } from '../src/processing/alert-publisher.service';
import { AlertRuleCache } from '../src/processing/alert-rules/rule-cache.service';
import { AlertRuleEngine } from '../src/processing/alert-rules/rule-engine.service';
import { RuleStateStore } from '../src/processing/alert-rules/rule-state.store';
import { TripStore } from '../src/processing/trip-store.service';
import { VehicleProcessor } from '../src/processing/vehicle-processor.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** One reading, with the same coordinates unless a caller moves them. */
function reading(at: Date, speedKmh: number): NormalizedPosition {
  return {
    timestamp: at, latitude: 31.2, longitude: 29.9, altitude: 0, heading: 0,
    satellites: 9, speedKmh, gpsValid: true, attributes: {},
  };
}

function instance(): { processor: VehicleProcessor; prisma: PrismaService } {
  const prisma = new PrismaService();
  return {
    processor: new VehicleProcessor(prisma, new TripStore(prisma), new AlertPublisher(prisma),
      new AlertRuleEngine(new AlertRuleCache(prisma), new RuleStateStore(prisma), new AlertPublisher(prisma))),
    prisma,
  };
}

/**
 * A device that re-uploads its buffer hands the rules the same record more than once: the forward path
 * passes the whole batch to `publish`, duplicates included (forward-ingest.service.ts:322), and only
 * the storage layer knows which rows were new.
 *
 * These tests hold the two answers together: a duplicate must change nothing about the trip, and the
 * only reason it could was that it weighed on the average-speed window before the trip tracker skipped
 * it by time. Measured here through the real processor, on a real database, with the vehicle's own
 * "validate by average speed" switch on.
 */
run('a batch carrying duplicates', () => {
  const prisma = createTestPrisma();
  const vehicleIds: string[] = [];

  async function vehicle(): Promise<string> {
    const created = await prisma.vehicle.create({
      data: { name: `dup-batch-${Date.now()}-${vehicleIds.length}`, minMoveSpeedKmh: 5, gpsCheck: true },
    });
    vehicleIds.push(created.id);
    return created.id;
  }

  async function tripsOf(vehicleId: string) {
    const trips = await prisma.trip.findMany({ where: { vehicleId }, orderBy: { startedAt: 'asc' } });
    return trips.map((t) => ({ startedAt: t.startedAt.toISOString(), endedAt: t.endedAt?.toISOString() ?? null }));
  }

  afterAll(async () => {
    for (const id of vehicleIds) await prisma.vehicle.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  /** Twelve km/h five times, then a stop, then six: the last three readings average exactly 6. */
  const sequence = (t0: number) => [12, 12, 12, 12, 12, 0, 6].map((speed, i) => reading(new Date(t0 + i * 10_000), speed));

  it('starts the same trip whether or not the stopped reading is repeated', async () => {
    const t0 = Date.now() - 600_000;
    const clean = await vehicle();
    const first = instance();
    await first.processor.process(clean, sequence(t0));
    await first.prisma.$disconnect();
    const cleanTrips = await tripsOf(clean);
    expect(cleanTrips).toHaveLength(1);

    for (const copies of [1, 99]) {
      const id = await vehicle();
      const batch = sequence(t0);
      const stopped = batch[5];
      for (let i = 0; i < copies; i += 1) batch.splice(6, 0, { ...stopped });
      const processor = instance();
      await processor.processor.process(id, batch);
      await processor.prisma.$disconnect();
      // A duplicate is the same instant with the same content: it cannot start, end or move a trip,
      // and it must not change the average that decides whether the next record counts as movement.
      expect(await tripsOf(id)).toEqual(cleanTrips);
    }
  });

  it('does not let a duplicate of a moving reading hold a trip open', async () => {
    const t0 = Date.now() - 600_000;
    const clean = await vehicle();
    const first = instance();
    // Moving for two minutes, then parked for six: the trip starts and then ends.
    await first.processor.process(clean, [
      ...Array.from({ length: 13 }, (_, i) => reading(new Date(t0 + i * 10_000), 40)),
      ...Array.from({ length: 37 }, (_, i) => reading(new Date(t0 + 130_000 + i * 10_000), 0)),
    ]);
    await first.prisma.$disconnect();
    const cleanTrips = await tripsOf(clean);
    expect(cleanTrips).toHaveLength(1);
    expect(cleanTrips[0].endedAt).not.toBeNull();

    const id = await vehicle();
    const processor = instance();
    const moving = Array.from({ length: 13 }, (_, i) => reading(new Date(t0 + i * 10_000), 40));
    const parked = Array.from({ length: 37 }, (_, i) => reading(new Date(t0 + 130_000 + i * 10_000), 0));
    // The same batch, with the last moving reading re-sent 99 times before the stop begins.
    await processor.processor.process(id, [...moving, ...Array.from({ length: 99 }, () => ({ ...moving[12] })), ...parked]);
    await processor.prisma.$disconnect();
    expect(await tripsOf(id)).toEqual(cleanTrips);
  });
});
