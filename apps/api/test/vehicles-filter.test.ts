import { buildVehicleOrder, buildVehicleWhere } from '../src/vehicles/vehicles.filter';

const now = new Date('2026-12-08T12:00:00Z');
const cutoff = new Date(now.getTime() - 600_000);
const today = new Date('2026-12-08T00:00:00Z');
const presenceCutoff = new Date(now.getTime() - 900_000);
const ctx = { now, offlineCutoff: cutoff, presenceCutoff, today };
const groupId = '3f1a6f0e-0d3d-4f4f-9f0e-111111111111';

describe('buildVehicleWhere: the ten filter conditions', () => {
  test('no filter means no where clause', () => {
    expect(buildVehicleWhere({}, ctx)).toEqual({});
    expect(buildVehicleWhere({ state: [], q: '   ' }, ctx)).toEqual({});
  });

  test('move is online and above the moving speed', () => {
    expect(buildVehicleWhere({ state: ['move'] }, ctx)).toEqual({
      AND: [{ AND: [{ lastPositionAt: { gte: cutoff } }, { lastSpeedKmh: { gt: 3 } }] }],
    });
  });

  test('stop is anything online and standing still, engine or not', () => {
    expect(buildVehicleWhere({ state: ['stop'] }, ctx)).toEqual({
      AND: [{ AND: [
        { lastPositionAt: { gte: cutoff } },
        { OR: [{ lastSpeedKmh: { lte: 3 } }, { lastSpeedKmh: null }] },
      ] }],
    });
  });

  test('the engine options read the ignition alone, online or not', () => {
    expect(buildVehicleWhere({ state: ['engine_on'] }, ctx)).toEqual({ AND: [{ ignition: true }] });
    expect(buildVehicleWhere({ state: ['engine_off'] }, ctx)).toEqual({
      AND: [{ OR: [{ ignition: false }, { ignition: null }] }],
    });
  });

  test('online and offline split on the device connection, with the last position as the fallback', () => {
    expect(buildVehicleWhere({ state: ['online'] }, ctx)).toEqual({
      AND: [{ OR: [
        { devices: { some: { lastSeenAt: { gte: presenceCutoff } } } },
        { AND: [
          { devices: { none: { lastSeenAt: { not: null } } } },
          { lastPositionAt: { gte: cutoff } },
        ] },
      ] }],
    });
    expect(buildVehicleWhere({ state: ['offline'] }, ctx)).toEqual({
      AND: [{ AND: [
        { devices: { none: { lastSeenAt: { gte: presenceCutoff } } } },
        { OR: [
          { devices: { some: { lastSeenAt: { not: null } } } },
          { OR: [{ lastPositionAt: null }, { lastPositionAt: { lt: cutoff } }] },
        ] },
      ] }],
    });
  });

  test('park is standing still with the engine off', () => {
    expect(buildVehicleWhere({ state: ['park'] }, ctx)).toEqual({
      AND: [{ AND: [
        { lastPositionAt: { gte: cutoff } },
        { OR: [{ lastSpeedKmh: { lte: 3 } }, { lastSpeedKmh: null }] },
        { OR: [{ ignition: false }, { ignition: null }] },
      ] }],
    });
  });

  test('idle is standing still with the engine on', () => {
    expect(buildVehicleWhere({ state: ['idle'] }, ctx)).toEqual({
      AND: [{ AND: [
        { lastPositionAt: { gte: cutoff } },
        { OR: [{ lastSpeedKmh: { lte: 3 } }, { lastSpeedKmh: null }] },
        { ignition: true },
      ] }],
    });
  });

  test('expired is a SIM that ran out today or earlier', () => {
    expect(buildVehicleWhere({ state: ['expired'] }, ctx)).toEqual({ AND: [{ simExpiresAt: { lte: today } }] });
  });

  test('inactive is a vehicle whose devices are all switched off', () => {
    expect(buildVehicleWhere({ state: ['inactive'] }, ctx)).toEqual({
      AND: [{ AND: [{ devices: { some: {} } }, { devices: { none: { enabled: true } } }] }],
    });
  });

  test('several states are OR-ed, so they add up', () => {
    const where = buildVehicleWhere({ state: ['move', 'offline'] }, ctx) as { AND: { OR: unknown[] }[] };
    expect(where.AND[0].OR).toHaveLength(2);
  });
});

describe('buildVehicleWhere: the rest of the filter', () => {
  test('last contact is measured in seconds, and a vehicle that never reported is infinitely old', () => {
    expect(buildVehicleWhere({ seenFromSeconds: 3600 }, ctx)).toEqual({
      AND: [{ OR: [
        { lastPositionAt: null },
        { lastPositionAt: { lte: new Date(now.getTime() - 3_600_000) } },
      ] }],
    });
    expect(buildVehicleWhere({ seenToSeconds: 300 }, ctx)).toEqual({
      AND: [{ lastPositionAt: { gte: new Date(now.getTime() - 300_000) } }],
    });
  });

  test('online and offline are minutes on the last contact, and both apply together', () => {
    expect(buildVehicleWhere({ online: 5 }, ctx)).toEqual({
      AND: [{ lastPositionAt: { gte: new Date(now.getTime() - 300_000) } }],
    });
    // A vehicle that never reported counts as contacted long ago.
    expect(buildVehicleWhere({ offline: 30 }, ctx)).toEqual({
      AND: [{ OR: [
        { lastPositionAt: null },
        { lastPositionAt: { lte: new Date(now.getTime() - 1_800_000) } },
      ] }],
    });
    expect(buildVehicleWhere({ online: 0 }, ctx)).toEqual({ AND: [{ lastPositionAt: { gte: now } }] });
    // Both together narrow, they do not widen: two clauses, AND-ed.
    const both = buildVehicleWhere({ online: 120, offline: 0 }, ctx) as { AND: unknown[] };
    expect(both.AND).toHaveLength(2);
  });

  test('groups filter by membership, "none" by having none', () => {
    expect(buildVehicleWhere({ groupId }, ctx)).toEqual({ AND: [{ groupId }] });
    expect(buildVehicleWhere({ groupId: 'none' }, ctx)).toEqual({ AND: [{ groupId: null }] });
  });

  test('free text searches name, plate, owner and IMEI', () => {
    expect(buildVehicleWhere({ q: ' شاحنة ' }, ctx)).toEqual({
      AND: [{ OR: [
        { name: { contains: 'شاحنة', mode: 'insensitive' } },
        { plate: { contains: 'شاحنة', mode: 'insensitive' } },
        { ownerName: { contains: 'شاحنة', mode: 'insensitive' } },
        { devices: { some: { imei: { contains: 'شاحنة' } } } },
      ] }],
    });
  });
});

describe('buildVehicleOrder', () => {
  // The chosen column first, then the tiebreakers that make the list a stable sequence: without them
  // two vehicles with the same name come back in whatever order the database reads them, and a page
  // boundary can show one of them twice and the other never.
  const TIES = [{ createdAt: 'asc' }, { id: 'asc' }];

  test('defaults to name ascending, the order the list always had', () => {
    expect(buildVehicleOrder()).toEqual([{ name: 'asc' }, ...TIES]);
    expect(buildVehicleOrder('unknown', 'desc')).toEqual([{ name: 'desc' }, ...TIES]);
  });

  test('maps the sortable columns', () => {
    expect(buildVehicleOrder('lastSeen', 'desc')).toEqual([{ lastPositionAt: 'desc' }, ...TIES]);
    expect(buildVehicleOrder('speedKmh')).toEqual([{ lastSpeedKmh: 'asc' }, ...TIES]);
    expect(buildVehicleOrder('group', 'asc')).toEqual([{ group: { name: 'asc' } }, ...TIES]);
    expect(buildVehicleOrder('plate', 'desc')).toEqual([{ plate: 'desc' }, ...TIES]);
  });
});
