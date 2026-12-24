import { NormalizedPosition } from '@awcit/core';
import { createTestPrisma } from './support/test-database';
import { PrismaService } from '../src/persistence/prisma.service';
import { AlertPublisher } from '../src/processing/alert-publisher.service';
import { AlertRuleCache } from '../src/processing/alert-rules/rule-cache.service';
import { AlertRuleEngine } from '../src/processing/alert-rules/rule-engine.service';
import { RuleStateStore } from '../src/processing/alert-rules/rule-state.store';
import { TripStore } from '../src/processing/trip-store.service';
import { VehicleProcessor } from '../src/processing/vehicle-processor.service';
import { alertMessage } from '../src/processing/alert-rules/messages';

/**
 * The rules engine against a real migrated database, through the same processor a packet reaches.
 *
 * The unit suite proves the evaluation. This proves the wiring: that the rules an operator saved are
 * the ones the ingest loads, that a fired rule writes a row carrying its own id, its message and the
 * measured speed, that the fixed vehicle-limit check stands down where a rule covers the same ground,
 * and that an episode survives a restart instead of alerting twice.
 *
 * Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
 */
const run = process.env.DATABASE_URL ? describe : describe.skip;

/** One reading as the adapters hand it to the rules. */
function reading(at: Date, speedKmh: number, extra: { lat?: number; lon?: number; ignition?: boolean } = {}): NormalizedPosition {
  return {
    timestamp: at,
    latitude: extra.lat ?? 24.75,
    longitude: extra.lon ?? 46.65,
    altitude: 0,
    heading: 0,
    satellites: 9,
    speedKmh,
    gpsValid: true,
    attributes: extra.ignition === undefined ? {} : { ignition: extra.ignition },
  };
}

/** A processor with its own connections and its own empty caches: what a restarted ingest boots with. */
function instance() {
  const prisma = new PrismaService();
  const alerts = new AlertPublisher(prisma);
  const cache = new AlertRuleCache(prisma);
  return {
    prisma,
    cache,
    processor: new VehicleProcessor(
      prisma, new TripStore(prisma), alerts,
      new AlertRuleEngine(cache, new RuleStateStore(prisma), alerts),
    ),
  };
}

const square = [
  { lat: 24.70, lon: 46.60 }, { lat: 24.70, lon: 46.70 },
  { lat: 24.80, lon: 46.70 }, { lat: 24.80, lon: 46.60 },
];

run('alert rules, end to end', () => {
  const prisma = createTestPrisma();
  const created: string[] = [];
  let vehicleId = '';
  let otherVehicleId = '';
  let zoneId = '';
  let zoneName = '';

  beforeAll(async () => {
    const stamp = Date.now();
    const vehicle = await prisma.vehicle.create({ data: { name: `rules-${stamp}`, plate: 'RUL 001' } });
    vehicleId = vehicle.id;
    const other = await prisma.vehicle.create({ data: { name: `rules-other-${stamp}` } });
    otherVehicleId = other.id;
    const zone = await prisma.geofence.create({ data: { name: `rules-zone-${stamp}`, shape: 'polygon', polygon: square } });
    zoneId = zone.id;
    zoneName = zone.name;
  });

  afterAll(async () => {
    // A vehicle takes its alerts, its episodes and its device links with it; the rules are the test's own.
    if (vehicleId) await prisma.vehicle.delete({ where: { id: vehicleId } }).catch(() => undefined);
    if (otherVehicleId) await prisma.vehicle.delete({ where: { id: otherVehicleId } }).catch(() => undefined);
    if (zoneId) await prisma.geofence.delete({ where: { id: zoneId } }).catch(() => undefined);
    if (created.length) await prisma.alertRule.deleteMany({ where: { id: { in: created } } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  /** A rule on this vehicle, unless the test says which vehicles it watches. */
  async function rule(data: {
    name: string; type: string; params: Record<string, unknown>;
    vehicles?: string[]; enabled?: boolean; zones?: string[];
  }) {
    const vehicles = data.vehicles ?? [vehicleId];
    const created_ = await prisma.alertRule.create({
      data: {
        name: data.name,
        type: data.type as never,
        params: data.params as never,
        enabled: data.enabled ?? true,
        ...(vehicles.length ? { devices: { create: vehicles.map((id) => ({ vehicleId: id })) } } : {}),
        ...(data.zones?.length ? { zones: { create: data.zones.map((id) => ({ geofenceId: id })) } } : {}),
      },
    });
    created.push(created_.id);
    return created_;
  }

  beforeEach(async () => {
    // Each test starts from a vehicle with no alerts and no episodes.
    await prisma.alert.deleteMany({ where: { vehicleId: { in: [vehicleId, otherVehicleId] } } });
    await prisma.alertRuleState.deleteMany({ where: { vehicleId: { in: [vehicleId, otherVehicleId] } } });
    await prisma.overspeedState.deleteMany({ where: { vehicleId: { in: [vehicleId, otherVehicleId] } } });
    await prisma.alertRule.deleteMany({ where: { id: { in: created } } });
    created.length = 0;
  });

  it('fires the rule the operator wrote, with its id, its message and the measured speed', async () => {
    const overspeed = await rule({ name: 'تجاوز 90', type: 'overspeed', params: { speedLimitKmh: 90, durationSeconds: 0 } });
    const p = instance();
    await p.processor.process(vehicleId, [reading(new Date(Date.now() - 5_000), 120)]);
    await p.prisma.$disconnect();

    const rows = await prisma.alert.findMany({ where: { vehicleId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].ruleId).toBe(overspeed.id);
    expect(rows[0].type).toBe('overspeed');
    expect(rows[0].speedKmh).toBe(120);
    expect(rows[0].message).toContain('120');
    expect(rows[0].message).toContain('90');
    expect((rows[0].data as Record<string, unknown>).limitKmh).toBe(90);
  });

  it('stands the fixed vehicle-limit check down where a rule covers the same ground', async () => {
    // The vehicle's own limit is 60, the rule's is 90. At 75 the vehicle-limit check would have fired;
    // it must not, or the same reading produces two alerts about one event.
    await prisma.vehicle.update({ where: { id: vehicleId }, data: { speedLimitKmh: 60 } });
    await rule({ name: 'تجاوز 90', type: 'overspeed', params: { speedLimitKmh: 90, durationSeconds: 0 } });
    const p = instance();
    await p.processor.process(vehicleId, [reading(new Date(Date.now() - 5_000), 75)]);
    await p.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId } })).toBe(0);
    await prisma.vehicle.update({ where: { id: vehicleId }, data: { speedLimitKmh: null } });
  });

  it('keeps the vehicle-limit check when no rule watches the vehicle', async () => {
    await prisma.vehicle.update({ where: { id: vehicleId }, data: { speedLimitKmh: 60 } });
    const p = instance();
    // The fixed check holds its episode for 30 seconds before it fires, so it needs two readings.
    await p.processor.process(vehicleId, [reading(new Date(Date.now() - 45_000), 75)]);
    await p.processor.process(vehicleId, [reading(new Date(Date.now() - 5_000), 75)]);
    await p.prisma.$disconnect();
    const rows = await prisma.alert.findMany({ where: { vehicleId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].ruleId).toBeNull();
    // The fixed check writes its own line and its speed now, the same wording a rule of the same type
    // writes: a row with nothing in «رسالة» told an operator that something happened, not what.
    expect(rows[0].message).toBe(alertMessage('overspeed', { speedKmh: 75, limitKmh: 60 }));
    expect(rows[0].speedKmh).toBe(75);
    await prisma.vehicle.update({ where: { id: vehicleId }, data: { speedLimitKmh: null } });
  });

  it('ignores a rule that watches another vehicle, and a rule that is switched off', async () => {
    await rule({ name: 'لسيارة أخرى', type: 'overspeed', params: { speedLimitKmh: 90, durationSeconds: 0 }, vehicles: [otherVehicleId] });
    await rule({ name: 'موقوفة', type: 'overspeed', params: { speedLimitKmh: 90, durationSeconds: 0 }, enabled: false });
    const p = instance();
    await p.processor.process(vehicleId, [reading(new Date(Date.now() - 5_000), 120)]);
    await p.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId } })).toBe(0);
  });

  it('raises one alert for one position, however often the position is processed', async () => {
    await rule({ name: 'تجاوز 90', type: 'overspeed', params: { speedLimitKmh: 90, durationSeconds: 0 } });
    const at = new Date(Date.now() - 5_000);
    const first = instance();
    await first.processor.process(vehicleId, [reading(at, 120)]);
    await first.prisma.$disconnect();
    const second = instance();
    await second.processor.process(vehicleId, [reading(at, 120)]);
    await second.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId } })).toBe(1);
  });

  it('continues an episode across a restart instead of alerting twice', async () => {
    const overspeed = await rule({ name: 'تجاوز 90', type: 'overspeed', params: { speedLimitKmh: 90, durationSeconds: 60 } });
    const t0 = Date.now() - 120_000;

    const first = instance();
    await first.processor.process(vehicleId, [reading(new Date(t0), 120)]);
    await first.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId } })).toBe(0);
    const stored = await prisma.alertRuleState.findUnique({ where: { vehicleId_ruleId: { vehicleId, ruleId: overspeed.id } } });
    expect(stored?.state).toMatchObject({ alerted: false });

    // A brand-new processor (a restart) picks the episode up where the previous one left it.
    const second = instance();
    await second.processor.process(vehicleId, [reading(new Date(t0 + 70_000), 120)]);
    await second.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId } })).toBe(1);

    const third = instance();
    await third.processor.process(vehicleId, [reading(new Date(t0 + 80_000), 125)]);
    await third.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId } })).toBe(1);
  });

  it('fires a geofence rule on the crossing, names the zone and does not double it with the zone\'s own switch', async () => {
    await rule({ name: 'دخول المستودع', type: 'geofence_enter', params: { zoneIds: [zoneId] }, zones: [zoneId] });
    const t = Date.now() - 60_000;
    const p = instance();
    // The first reading only records where the vehicle is; the second one is the crossing.
    await p.processor.process(vehicleId, [reading(new Date(t), 30, { lat: 24.60, lon: 46.65 })]);
    await p.processor.process(vehicleId, [reading(new Date(t + 30_000), 30, { lat: 24.75, lon: 46.65 })]);
    await p.prisma.$disconnect();

    const rows = await prisma.alert.findMany({ where: { vehicleId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe('geofence_enter');
    expect(rows[0].geofenceId).toBe(zoneId);
    expect(rows[0].message).toContain(zoneName);
  });
});
