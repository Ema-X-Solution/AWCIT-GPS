import { createTestPrisma } from './support/test-database';
import { NormalizedPosition } from '@awcit/core';
import { PrismaService } from '../src/persistence/prisma.service';
import { AlertPublisher } from '../src/processing/alert-publisher.service';
import { AlertRuleCache } from '../src/processing/alert-rules/rule-cache.service';
import { AlertRuleEngine } from '../src/processing/alert-rules/rule-engine.service';
import { RuleStateStore } from '../src/processing/alert-rules/rule-state.store';
import { alertMessage } from '../src/processing/alert-rules/messages';
import { TripStore } from '../src/processing/trip-store.service';
import { VehicleProcessor } from '../src/processing/vehicle-processor.service';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** One reading as the adapters hand it to the rules. */
function reading(at: Date, speedKmh: number, lat = 31.2, lon = 29.9): NormalizedPosition {
  return {
    timestamp: at, latitude: lat, longitude: lon, altitude: 0, heading: 0,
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
 * The two fixed checks - overspeed and the zone's own enter/exit - raise an alert without a rule
 * behind them, so nothing else writes its text. These tests hold them to the same shape the rule
 * engine's alerts have: a message the events table can print, and the speed the car was doing.
 */
run('the fixed checks write what the alert says', () => {
  const prisma = createTestPrisma();
  const created: { vehicles: string[]; geofences: string[] } = { vehicles: [], geofences: [] };

  afterAll(async () => {
    for (const id of created.vehicles) {
      await prisma.alert.deleteMany({ where: { vehicleId: id } }).catch(() => undefined);
      await prisma.overspeedState.deleteMany({ where: { vehicleId: id } }).catch(() => undefined);
      await prisma.vehicle.delete({ where: { id } }).catch(() => undefined);
    }
    for (const id of created.geofences) {
      await prisma.alert.deleteMany({ where: { geofenceId: id } }).catch(() => undefined);
      await prisma.geofence.delete({ where: { id } }).catch(() => undefined);
    }
    await prisma.$disconnect();
  });

  it('an overspeed alert carries its message and the speed that broke the limit', async () => {
    const vehicle = await prisma.vehicle.create({
      data: { name: `message-overspeed-${Date.now()}`, speedLimitKmh: 90, minMoveSpeedKmh: 6 },
    });
    created.vehicles.push(vehicle.id);

    const t0 = Date.now() - 120_000;
    const p = instance();
    await p.processor.process(vehicle.id, [reading(new Date(t0), 120)]);
    await p.processor.process(vehicle.id, [reading(new Date(t0 + 40_000), 120)]);
    await p.prisma.$disconnect();

    const alert = await prisma.alert.findFirstOrThrow({ where: { vehicleId: vehicle.id, type: 'overspeed' } });
    expect(alert.message).toBe(alertMessage('overspeed', { speedKmh: 120, limitKmh: 90 }));
    expect(alert.message).toContain('120');
    expect(alert.speedKmh).toBe(120);
  });

  it('a zone alert names the zone it happened in, and carries the speed', async () => {
    const vehicle = await prisma.vehicle.create({
      data: { name: `message-geofence-${Date.now()}`, minMoveSpeedKmh: 6 },
    });
    created.vehicles.push(vehicle.id);
    // No vehicles on the zone, so it watches every vehicle - the way an unlinked zone does.
    const zone = await prisma.geofence.create({
      data: { name: 'مستودع الشمال', shape: 'circle', centerLat: 31.2, centerLon: 29.9, radiusM: 500,
        alertOnEnter: true, alertOnExit: false },
    });
    created.geofences.push(zone.id);

    const t0 = Date.now() - 90_000;
    const p = instance();
    // First reading far outside: the zone learns the car is out without raising anything.
    await p.processor.process(vehicle.id, [reading(new Date(t0), 40, 31.5, 30.2)]);
    // Then inside it: the enter is the zone's own alert, with no rule behind it.
    await p.processor.process(vehicle.id, [reading(new Date(t0 + 30_000), 35, 31.2, 29.9)]);
    await p.prisma.$disconnect();

    const alert = await prisma.alert.findFirstOrThrow({ where: { vehicleId: vehicle.id, type: 'geofence_enter', geofenceId: zone.id } });
    expect(alert.message).toBe(alertMessage('geofence_enter', { zone: 'مستودع الشمال' }));
    expect(alert.message).toContain('مستودع الشمال');
    expect(alert.speedKmh).toBe(35);
    expect(alert.geofenceId).toBe(zone.id);
  });
});
