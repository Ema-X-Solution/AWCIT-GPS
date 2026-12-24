import { createTestPrisma } from './support/test-database';
import { PrismaService } from '../src/persistence/prisma.service';
import { AlertPublisher } from '../src/processing/alert-publisher.service';
import { AlertSweep } from '../src/processing/alert-rules/alert-sweep.service';
import { RuleStateStore } from '../src/processing/alert-rules/rule-state.store';

/**
 * The sweeper against a real migrated database.
 *
 * The two types no position can decide are raised by a timer, and what has to hold is what a timer makes
 * easy to get wrong: the same outage must not alert every minute, a vehicle that has never reported must
 * not alert at all, coming back online must end the episode, and two ingest containers sweeping at once
 * must still raise one alert.
 *
 * Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
 */
const run = process.env.DATABASE_URL ? describe : describe.skip;

const MINUTE = 60_000;
const now = (): Date => new Date();

/** A sweeper with its own connections, the way a second ingest instance builds one. */
function instance() {
  const prisma = new PrismaService();
  return { prisma, sweep: new AlertSweep(prisma, new RuleStateStore(prisma), new AlertPublisher(prisma)) };
}

run('the alert sweeper', () => {
  const prisma = createTestPrisma();
  const created: string[] = [];
  const vehicles: string[] = [];
  let quietId = '';
  let silentId = '';
  let expiringId = '';
  let expiredId = '';

  beforeAll(async () => {
    const stamp = Date.now();
    const quiet = await prisma.vehicle.create({
      data: { name: `sweep-quiet-${stamp}`, lastPositionAt: new Date(Date.now() - 120 * MINUTE), lastLat: 24.71, lastLon: 46.67 },
    });
    const silent = await prisma.vehicle.create({ data: { name: `sweep-silent-${stamp}` } });
    const expiring = await prisma.vehicle.create({
      data: { name: `sweep-expiring-${stamp}`, simExpiresAt: new Date(Date.now() + 3 * 24 * 60 * MINUTE) },
    });
    const expired = await prisma.vehicle.create({
      data: { name: `sweep-expired-${stamp}`, simExpiresAt: new Date(Date.now() - 2 * 24 * 60 * MINUTE) },
    });
    quietId = quiet.id;
    silentId = silent.id;
    expiringId = expiring.id;
    expiredId = expired.id;
    vehicles.push(quiet.id, silent.id, expiring.id, expired.id);
  });

  afterAll(async () => {
    for (const id of vehicles) await prisma.vehicle.delete({ where: { id } }).catch(() => undefined);
    if (created.length) await prisma.alertRule.deleteMany({ where: { id: { in: created } } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.alert.deleteMany({ where: { vehicleId: { in: vehicles } } });
    await prisma.alertRuleState.deleteMany({ where: { vehicleId: { in: vehicles } } });
    if (created.length) await prisma.alertRule.deleteMany({ where: { id: { in: created } } });
    created.length = 0;
  });

  async function rule(data: { name: string; type: string; params: Record<string, unknown>; vehicles: string[]; enabled?: boolean }) {
    const row = await prisma.alertRule.create({
      data: {
        name: data.name,
        type: data.type as never,
        params: data.params as never,
        enabled: data.enabled ?? true,
        devices: { create: data.vehicles.map((vehicleId) => ({ vehicleId })) },
      },
    });
    created.push(row.id);
    return row;
  }

  it('raises one alert per quiet vehicle, with the rule id and the message', async () => {
    const offline = await rule({ name: 'غير متصلة 30', type: 'offline_duration', params: { offlineMinutes: 30 }, vehicles: [quietId, silentId] });
    const expiry = await rule({ name: 'شريحة تنتهي', type: 'device_expiry', params: { days: 7, expiryState: 'sim_expiring' }, vehicles: [expiringId] });

    const p = instance();
    const result = await p.sweep.tick(now());
    await p.prisma.$disconnect();

    expect(result).toEqual({ offline: 1, expiry: 1 });
    const rows = await prisma.alert.findMany({ where: { vehicleId: { in: vehicles } } });
    expect(rows).toHaveLength(2);

    const offlineRow = rows.find((r) => r.type === 'offline_duration')!;
    expect(offlineRow.vehicleId).toBe(quietId);
    expect(offlineRow.ruleId).toBe(offline.id);
    expect(offlineRow.message).toContain('المدة الغير متصلة');
    expect(offlineRow.speedKmh).toBe(0);
    expect(offlineRow.lat).toBeCloseTo(24.71);
    // The vehicle that never reported is not an outage.
    expect(rows.some((r) => r.vehicleId === silentId)).toBe(false);

    const expiryRow = rows.find((r) => r.type === 'device_expiry')!;
    expect(expiryRow.ruleId).toBe(expiry.id);
    expect(expiryRow.message).toContain('انتهاء صلاحية الجهاز');
    expect(expiryRow.message).toContain('تنتهي في');
  });

  it('does not raise the same outage on the next tick', async () => {
    await rule({ name: 'غير متصلة 30', type: 'offline_duration', params: { offlineMinutes: 30 }, vehicles: [quietId] });
    await rule({ name: 'شريحة تنتهي', type: 'device_expiry', params: { days: 7, expiryState: 'sim_expiring' }, vehicles: [expiringId] });

    const first = instance();
    await first.sweep.tick(now());
    await first.prisma.$disconnect();

    const second = instance();
    const result = await second.sweep.tick(now());
    await second.prisma.$disconnect();

    expect(result).toEqual({ offline: 0, expiry: 0 });
    expect(await prisma.alert.count({ where: { vehicleId: { in: vehicles } } })).toBe(2);
  });

  it('ends the episode when the vehicle reports, and alerts again on the next outage', async () => {
    await rule({ name: 'غير متصلة 30', type: 'offline_duration', params: { offlineMinutes: 30 }, vehicles: [quietId] });
    const first = instance();
    await first.sweep.tick(now());
    await first.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId: quietId } })).toBe(1);

    // The vehicle is back: its last position is now.
    await prisma.vehicle.update({ where: { id: quietId }, data: { lastPositionAt: new Date() } });
    const back = instance();
    await back.sweep.tick(now());
    await back.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId: quietId } })).toBe(1);

    // And quiet again, from a different instant: a new outage, a new alert.
    await prisma.vehicle.update({ where: { id: quietId }, data: { lastPositionAt: new Date(Date.now() - 180 * MINUTE) } });
    const again = instance();
    await again.sweep.tick(now());
    await again.prisma.$disconnect();
    expect(await prisma.alert.count({ where: { vehicleId: quietId } })).toBe(2);
  });

  it('raises a SIM that has already expired, in the expired wording', async () => {
    await rule({ name: 'شريحة منتهية', type: 'device_expiry', params: { days: 7, expiryState: 'sim_expired' }, vehicles: [expiredId] });
    const p = instance();
    const result = await p.sweep.tick(now());
    await p.prisma.$disconnect();

    expect(result.expiry).toBe(1);
    const row = await prisma.alert.findFirst({ where: { vehicleId: expiredId } });
    expect(row?.message).toContain('انتهت في');
  });

  it('a switched-off rule raises nothing', async () => {
    await rule({ name: 'موقوفة', type: 'offline_duration', params: { offlineMinutes: 30 }, vehicles: [quietId], enabled: false });
    const p = instance();
    const result = await p.sweep.tick(now());
    await p.prisma.$disconnect();
    expect(result).toEqual({ offline: 0, expiry: 0 });
    expect(await prisma.alert.count({ where: { vehicleId: quietId } })).toBe(0);
  });

  it('two sweepers running at once raise one alert, not two', async () => {
    await rule({ name: 'غير متصلة 30', type: 'offline_duration', params: { offlineMinutes: 30 }, vehicles: [quietId] });
    const a = instance();
    const b = instance();
    const at = now();
    const [first, second] = await Promise.all([a.sweep.tick(at), b.sweep.tick(at)]);
    await a.prisma.$disconnect();
    await b.prisma.$disconnect();

    // One of them took the advisory lock and did the work; the other found it taken.
    expect(first.offline + second.offline).toBe(1);
    expect(await prisma.alert.count({ where: { vehicleId: quietId } })).toBe(1);
  });
});
