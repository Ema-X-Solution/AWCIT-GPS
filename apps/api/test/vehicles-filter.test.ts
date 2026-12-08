import { buildVehicleOrder, buildVehicleWhere } from '../src/vehicles/vehicles.filter';

const now = new Date('2026-12-08T00:00:00.000Z');
const ctx = { now, offlineAfterSeconds: 600 };
const cutoff = new Date(now.getTime() - 600_000);

describe('buildVehicleWhere', () => {
  test('no filter means no where clause', () => {
    expect(buildVehicleWhere({}, ctx)).toEqual({});
    expect(buildVehicleWhere({ status: [], q: '   ' }, ctx)).toEqual({});
  });

  test('offline covers never-seen and older-than-the-window vehicles', () => {
    expect(buildVehicleWhere({ status: ['offline'] }, ctx)).toEqual({
      AND: [{ OR: [{ lastPositionAt: null }, { lastPositionAt: { lt: cutoff } }] }],
    });
  });

  test('moving needs a fresh position above the moving speed', () => {
    expect(buildVehicleWhere({ status: ['moving'] }, ctx)).toEqual({
      AND: [{ lastPositionAt: { gte: cutoff }, lastSpeedKmh: { gt: 3 } }],
    });
  });

  test('idle and stopped split the slow vehicles on the ignition', () => {
    const parked = { OR: [{ lastSpeedKmh: { lte: 3 } }, { lastSpeedKmh: null }] };
    expect(buildVehicleWhere({ status: ['idle'] }, ctx)).toEqual({
      AND: [{ lastPositionAt: { gte: cutoff }, AND: [parked, { ignition: true }] }],
    });
    expect(buildVehicleWhere({ status: ['stopped'] }, ctx)).toEqual({
      AND: [{ lastPositionAt: { gte: cutoff }, AND: [parked, { OR: [{ ignition: false }, { ignition: null }] }] }],
    });
  });

  test('several statuses become one OR so they add up', () => {
    const where = buildVehicleWhere({ status: ['moving', 'stopped'] }, ctx) as { AND: { OR: unknown[] }[] };
    expect(where.AND[0].OR).toHaveLength(2);
  });

  test('from/to are ages in minutes, so they bound the timestamp from both sides', () => {
    expect(buildVehicleWhere({ lastContactMinutesFrom: 30 }, ctx)).toEqual({
      AND: [{ lastPositionAt: { lte: new Date(now.getTime() - 30 * 60_000) } }],
    });
    expect(buildVehicleWhere({ lastContactMinutesTo: 5 }, ctx)).toEqual({
      AND: [{ lastPositionAt: { gte: new Date(now.getTime() - 5 * 60_000) } }],
    });
    expect(buildVehicleWhere({ lastContactMinutesFrom: 30, lastContactMinutesTo: 5 }, ctx)).toEqual({
      AND: [{ lastPositionAt: { gte: new Date(now.getTime() - 5 * 60_000), lte: new Date(now.getTime() - 30 * 60_000) } }],
    });
  });

  test('groups filter by membership, ungrouped by having none', () => {
    const groupId = '3f1a6f0e-0d3d-4f4f-9f0e-111111111111';
    expect(buildVehicleWhere({ groupIds: [groupId] }, ctx)).toEqual({
      AND: [{ groups: { some: { groupId: { in: [groupId] } } } }],
    });
    expect(buildVehicleWhere({ ungrouped: true }, ctx)).toEqual({ AND: [{ groups: { none: {} } }] });
    // groupIds wins over ungrouped when both arrive.
    expect(buildVehicleWhere({ groupIds: [groupId], ungrouped: true }, ctx)).toEqual({
      AND: [{ groups: { some: { groupId: { in: [groupId] } } } }],
    });
  });

  test('free text searches the name and the plate', () => {
    expect(buildVehicleWhere({ q: ' شاحنة ' }, ctx)).toEqual({
      AND: [{ OR: [
        { name: { contains: 'شاحنة', mode: 'insensitive' } },
        { plate: { contains: 'شاحنة', mode: 'insensitive' } },
      ] }],
    });
  });
});

describe('buildVehicleOrder', () => {
  test('defaults to name ascending, the order the list always had', () => {
    expect(buildVehicleOrder()).toEqual({ name: 'asc' });
    expect(buildVehicleOrder('unknown', 'desc')).toEqual({ name: 'desc' });
  });

  test('maps the sortable columns', () => {
    expect(buildVehicleOrder('lastPositionAt', 'desc')).toEqual({ lastPositionAt: 'desc' });
    expect(buildVehicleOrder('speedKmh')).toEqual({ lastSpeedKmh: 'asc' });
    expect(buildVehicleOrder('createdAt')).toEqual({ createdAt: 'asc' });
  });
});
