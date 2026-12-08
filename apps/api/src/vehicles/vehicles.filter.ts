import { Prisma } from '@awcit/db';
import { MOVING_SPEED_KMH } from '../common/vehicle-status';
import { ListVehiclesQuery } from './vehicles.query';

const MINUTE_MS = 60_000;

/**
 * SQL for one status, written to match vehicleStatus() in common/vehicle-status.ts:
 * no position or one older than the offline window is offline; above the speed
 * threshold is moving; at or below it the ignition decides idle against stopped.
 */
function statusWhere(status: string, offlineCutoff: Date): Prisma.VehicleWhereInput {
  const parkedOrMoving = { OR: [{ lastSpeedKmh: { lte: MOVING_SPEED_KMH } }, { lastSpeedKmh: null }] };
  switch (status) {
    case 'offline':
      return { OR: [{ lastPositionAt: null }, { lastPositionAt: { lt: offlineCutoff } }] };
    case 'moving':
      return { lastPositionAt: { gte: offlineCutoff }, lastSpeedKmh: { gt: MOVING_SPEED_KMH } };
    case 'idle':
      return { lastPositionAt: { gte: offlineCutoff }, AND: [parkedOrMoving, { ignition: true }] };
    case 'stopped':
      return { lastPositionAt: { gte: offlineCutoff }, AND: [parkedOrMoving, { OR: [{ ignition: false }, { ignition: null }] }] };
    default:
      return {};
  }
}

/**
 * Turns the list query into a Prisma where. Status is computed, so it becomes an
 * OR over the status clauses; everything else is a plain column filter.
 */
export function buildVehicleWhere(
  query: ListVehiclesQuery,
  ctx: { now: Date; offlineAfterSeconds: number },
): Prisma.VehicleWhereInput {
  const and: Prisma.VehicleWhereInput[] = [];

  if (query.status?.length) {
    const offlineCutoff = new Date(ctx.now.getTime() - ctx.offlineAfterSeconds * 1000);
    const clauses = query.status.map((status) => statusWhere(status, offlineCutoff));
    and.push(clauses.length === 1 ? clauses[0] : { OR: clauses });
  }

  if (query.groupIds?.length) {
    and.push({ groups: { some: { groupId: { in: query.groupIds } } } });
  } else if (query.ungrouped) {
    and.push({ groups: { none: {} } });
  }

  // From/to are ages in minutes, so the older bound becomes the smaller timestamp.
  const lastContact: Prisma.DateTimeNullableFilter = {};
  if (query.lastContactMinutesFrom !== undefined) {
    lastContact.lte = new Date(ctx.now.getTime() - query.lastContactMinutesFrom * MINUTE_MS);
  }
  if (query.lastContactMinutesTo !== undefined) {
    lastContact.gte = new Date(ctx.now.getTime() - query.lastContactMinutesTo * MINUTE_MS);
  }
  if (Object.keys(lastContact).length) and.push({ lastPositionAt: lastContact });

  const text = query.q?.trim();
  if (text) {
    and.push({
      OR: [
        { name: { contains: text, mode: 'insensitive' } },
        { plate: { contains: text, mode: 'insensitive' } },
      ],
    });
  }

  return and.length ? { AND: and } : {};
}

/** Default order stays name-ascending, the order the map list always had. */
export function buildVehicleOrder(
  sort?: string,
  order?: 'asc' | 'desc',
): Prisma.VehicleOrderByWithRelationInput {
  const direction = order ?? 'asc';
  switch (sort) {
    case 'lastPositionAt': return { lastPositionAt: direction };
    case 'speedKmh': return { lastSpeedKmh: direction };
    case 'createdAt': return { createdAt: direction };
    default: return { name: direction };
  }
}
