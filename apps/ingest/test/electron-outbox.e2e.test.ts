import { createPrisma, PrismaClient } from '@awcit/db';
import { PrismaElectronOutboxStore } from '../src/electron/prisma-electron-outbox.store';

// Needs DATABASE_URL pointing at a migrated database. Skipped otherwise.
const run = process.env.DATABASE_URL ? describe : describe.skip;

const IMEI = '869000000000777';
const GROUP = 'PB trucks (electron test)';
const OTHER_GROUP = 'AWCIT own (electron test)';

/**
 * The queue as PostgreSQL enforces it, with the group switch deciding who is in it.
 *
 * The properties asserted here are the database's own: a car in a switched-on group is queued, a car in
 * a group that is off (or in none) contributes exactly zero rows, taking a car out of the group stops
 * it, the per-car unit id overrides the IMEI default, and the unique key makes a replay, a backfill and
 * a live record one queued event. The claim is leased, so a second pass in the same moment takes
 * nothing.
 */
run('the Electron queue', () => {
  const prisma: PrismaClient = createPrisma();
  const store = new PrismaElectronOutboxStore(prisma as never);
  let groupId: string;
  let otherGroupId: string;
  let vehicleId: string;
  let deviceId: string;

  const position = (secondsAgo: number, overrides: Partial<{ speedKmh: number; ignition: boolean; gpsValid: boolean }> = {}) => ({
    ts: new Date(Date.now() - secondsAgo * 1000),
    fingerprint: `v2:${secondsAgo}-${overrides.speedKmh ?? 40}`,
    gpsValid: overrides.gpsValid ?? true,
    speedKmh: overrides.speedKmh ?? 40,
    ignition: overrides.ignition ?? true,
  });

  const enqueue = (records: Array<{ ts: Date; fingerprint: string; gpsValid: boolean; speedKmh: number; ignition: boolean }>) =>
    prisma.$transaction((tx) => store.enqueuePositions(tx, { imei: IMEI, vehicleId }, records));

  const setGroup = (id: string | null, enabled = true) =>
    prisma.vehicle.update({ where: { id: vehicleId }, data: { groupId: id } }).then(() =>
      id === null ? null : prisma.vehicleGroup.update({ where: { id }, data: { electronEnabled: enabled } }),
    );

  beforeAll(async () => {
    await prisma.electronOutbox.deleteMany({ where: { deviceId: IMEI } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { plate: 'ELC 001' } });
    await prisma.vehicleGroup.deleteMany({ where: { name: { in: [GROUP, OTHER_GROUP] } } });

    const group = await prisma.vehicleGroup.create({ data: { name: GROUP, entity: 'PB', electronEnabled: false } });
    const other = await prisma.vehicleGroup.create({ data: { name: OTHER_GROUP, entity: 'AWCIT' } });
    groupId = group.id;
    otherGroupId = other.id;
    const vehicle = await prisma.vehicle.create({ data: { name: 'Electron truck', plate: 'ELC 001', groupId } });
    vehicleId = vehicle.id;
    const device = await prisma.device.create({ data: { imei: IMEI, vehicleId, route: 'gateway', protocol: 'gt06' } });
    deviceId = device.id;
  });

  afterAll(async () => {
    await prisma.electronOutbox.deleteMany({ where: { deviceId: IMEI } });
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.device.deleteMany({ where: { imei: IMEI } });
    await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
    await prisma.vehicleGroup.deleteMany({ where: { id: { in: [groupId, otherGroupId] } } });
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.electronOutbox.deleteMany({ where: { deviceId: IMEI } });
    await prisma.position.deleteMany({ where: { deviceId } });
    await prisma.vehicle.update({ where: { id: vehicleId }, data: { groupId, electronUnitId: null } });
    await prisma.vehicleGroup.update({ where: { id: groupId }, data: { electronEnabled: false } });
    await prisma.vehicleGroup.update({ where: { id: otherGroupId }, data: { electronEnabled: false } });
  });

  it('queues nothing while the group is switched off', async () => {
    expect(await enqueue([position(300)])).toBe(0);
    expect(await prisma.electronOutbox.count({ where: { deviceId: IMEI } })).toBe(0);
  });

  it('queues nothing for a car in no group at all', async () => {
    await setGroup(null);
    expect(await enqueue([position(300)])).toBe(0);
  });

  it('queues nothing for a car in a group nobody switched on, whatever another group does', async () => {
    await prisma.vehicleGroup.update({ where: { id: otherGroupId }, data: { electronEnabled: true } });
    await setGroup(otherGroupId, true);
    await setGroup(groupId, false);
    expect(await enqueue([position(300)])).toBe(0);
  });

  it('queues one row per position once the group is on, with the IMEI as the unit id by default', async () => {
    await setGroup(groupId, true);
    const first = position(300);
    expect(await enqueue([first])).toBe(1);

    const rows = await prisma.electronOutbox.findMany({ where: { deviceId: IMEI } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ deviceId: IMEI, unitId: IMEI, vehicleId, status: 'pending', attempts: 0 });
  });

  it('uses the car’s own unit id when it has one', async () => {
    await setGroup(groupId, true);
    await prisma.vehicle.update({ where: { id: vehicleId }, data: { electronUnitId: 'SIM-U1' } });
    await enqueue([position(300)]);
    const rows = await prisma.electronOutbox.findMany({ where: { deviceId: IMEI } });
    expect(rows[0].unitId).toBe('SIM-U1');
  });

  it('stops a car the moment it leaves the group, and starts it again when it comes back', async () => {
    await setGroup(groupId, true);
    expect(await enqueue([position(360)])).toBe(1);

    await setGroup(null);
    expect(await enqueue([position(240)])).toBe(0);
    expect(await prisma.electronOutbox.count({ where: { deviceId: IMEI } })).toBe(1);

    await setGroup(groupId, true);
    expect(await enqueue([position(120)])).toBe(1);
    expect(await prisma.electronOutbox.count({ where: { deviceId: IMEI } })).toBe(2);
  });

  it('never queues the same position twice, whatever path brings it back', async () => {
    await setGroup(groupId, true);
    const p = position(420);
    await enqueue([p]);
    await enqueue([p]); // a replay
    await enqueue([p, p]); // one batch that repeats itself
    expect(await prisma.electronOutbox.count({ where: { deviceId: IMEI } })).toBe(1);
  });

  it('skips a position with no fix, because 0,0 is not a place', async () => {
    await setGroup(groupId, true);
    expect(await enqueue([{ ...position(540), gpsValid: false }])).toBe(0);
  });

  it('claims what is due, leases it, and hands back the position it describes', async () => {
    await setGroup(groupId, true);
    const p = position(180);
    await prisma.position.create({
      data: {
        deviceId,
        vehicleId,
        ts: p.ts,
        lat: 24.7136,
        lon: 46.6753,
        speedKmh: 80,
        heading: 45,
        altitude: 12,
        satellites: 10,
        gpsValid: true,
        attributes: { ignition: true, externalVoltageMv: 13200 },
        fingerprint: p.fingerprint,
        deviceTime: p.ts,
      },
    });
    await enqueue([p]);

    const claimed = await store.claim(10, new Date(), 60);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({ deviceId: IMEI, unitId: IMEI, attempts: 1 });
    expect(claimed[0].position).toMatchObject({ latitude: 24.7136, longitude: 46.6753, speedKmh: 80, gpsValid: true });

    // Leased: a second pass in the same moment takes nothing.
    expect(await store.claim(10, new Date(), 60)).toHaveLength(0);

    await store.settle([{ id: claimed[0].id, status: 'sent', httpStatus: 202, eventId: 'evt-1' }], new Date());
    const after = await prisma.electronOutbox.findUniqueOrThrow({ where: { id: claimed[0].id } });
    expect(after).toMatchObject({ status: 'sent', httpStatus: 202, eventId: 'evt-1', lockedUntil: null });
    expect(after.processedAt).not.toBeNull();
  });

  it('leaves a retried row pending, with the time it may be taken again', async () => {
    await setGroup(groupId, true);
    await enqueue([position(240)]);
    const [claimed] = await store.claim(10, new Date(), 60);
    const later = new Date(Date.now() + 30_000);
    await store.settle([{ id: claimed.id, status: 'pending', httpStatus: 503, lastError: 'UNAVAILABLE', availableAt: later }], new Date());

    const row = await prisma.electronOutbox.findUniqueOrThrow({ where: { id: claimed.id } });
    expect(row.status).toBe('pending');
    expect(row.httpStatus).toBe(503);
    expect(row.processedAt).toBeNull();
    // Not due yet, so not claimed.
    expect(await store.claim(10, new Date(), 60)).toHaveLength(0);
    // Due at its own time.
    expect(await store.claim(10, new Date(later.getTime() + 1000), 60)).toHaveLength(1);
  });

  it('expires what is past the guide’s window instead of retrying it forever', async () => {
    await setGroup(groupId, true);
    await enqueue([position(25 * 3600)]);
    const expired = await store.expire(new Date(Date.now() - 24 * 3600_000));
    expect(expired).toBeGreaterThanOrEqual(1);
    expect(await store.claim(10, new Date(), 60)).toHaveLength(0);
  });

  it('queues one event out of two ten seconds apart, because the partner takes one per 30 seconds', async () => {
    await setGroup(groupId, true);
    const first = position(120);
    const second = position(110);
    expect(await enqueue([first])).toBe(1);
    expect(await enqueue([second])).toBe(0);
    expect(await prisma.electronOutbox.count({ where: { deviceId: IMEI } })).toBe(1);
  });

  it('queues both when they are 31 seconds apart', async () => {
    await setGroup(groupId, true);
    expect(await enqueue([position(120)])).toBe(1);
    expect(await enqueue([position(89)])).toBe(1);
    expect(await prisma.electronOutbox.count({ where: { deviceId: IMEI } })).toBe(2);
  });

  it('drops a second report from a stationary, switched-off vehicle thirty minutes later', async () => {
    await setGroup(groupId, true);
    const stopped = { speedKmh: 0, ignition: false };
    expect(await enqueue([position(3600, stopped)])).toBe(1);
    expect(await enqueue([position(1800, stopped)])).toBe(0);
    expect(await prisma.electronOutbox.count({ where: { deviceId: IMEI } })).toBe(1);
  });

  it('queues both when the stationary vehicle reports 61 minutes apart', async () => {
    await setGroup(groupId, true);
    const stopped = { speedKmh: 0, ignition: false };
    expect(await enqueue([position(7320, stopped)])).toBe(1);
    expect(await enqueue([position(3660, stopped)])).toBe(1);
    expect(await prisma.electronOutbox.count({ where: { deviceId: IMEI } })).toBe(2);
  });

  it('leaves no trace at all for a position the rate rule skipped', async () => {
    await setGroup(groupId, true);
    await enqueue([position(120)]);
    await enqueue([position(110)]);
    const rows = await prisma.electronOutbox.findMany({ where: { deviceId: IMEI } });
    expect(rows).toHaveLength(1);
    // Not failed, not pending, not deferred: the skipped report has no row of any status.
    expect(rows.map((r) => r.status)).toEqual(['pending']);
  });

  it('queues the last hours from what is already stored, and only for switched-on groups', async () => {
    const p = position(660);
    await prisma.position.create({
      data: {
        deviceId,
        vehicleId,
        ts: p.ts,
        lat: 24.7,
        lon: 46.6,
        speedKmh: 40,
        heading: 90,
        altitude: 5,
        satellites: 8,
        gpsValid: true,
        attributes: {},
        fingerprint: p.fingerprint,
        deviceTime: p.ts,
      },
    });

    const from = new Date(Date.now() - 3600_000);
    const to = new Date();
    // Group off: nothing to queue, whatever is stored.
    expect(await store.backfill(from, to, 1000)).toBe(0);

    await setGroup(groupId, true);
    expect(await store.backfill(from, to, 1000)).toBe(1);
    expect(await store.backfill(from, to, 1000)).toBe(0); // the second run adds nothing
    // An older window does not reach it.
    expect(await store.backfill(new Date(Date.now() - 30 * 24 * 3600_000), new Date(Date.now() - 3600_000), 1000)).toBe(0);
  });
});
