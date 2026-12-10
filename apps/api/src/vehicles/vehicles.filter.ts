import { Prisma } from '@awcit/db';
import { StatusContext, stateOption } from './status-options';
import { TABLE_SORTS, VehicleFilterQuery } from './vehicles.query';

const SECOND_MS = 1_000;
const MINUTE_MS = 60_000;

/**
 * The Prisma where behind GET /vehicles. The status options carry their own clauses
 * (status-options.ts), so the map and the table agree on what a status means.
 */
export function buildVehicleWhere(
  query: VehicleFilterQuery,
  ctx: StatusContext & { now: Date; scope?: string[] | null },
): Prisma.VehicleWhereInput {
  const and: Prisma.VehicleWhereInput[] = [];

  // The account's own vehicles first: an empty scope has to match nothing, not everything.
  if (ctx.scope !== undefined && ctx.scope !== null) and.push({ id: { in: ctx.scope } });

  if (query.state?.length) {
    const clauses = query.state.map((key) => stateOption(key)?.prisma?.(ctx)).filter(Boolean) as Prisma.VehicleWhereInput[];
    if (clauses.length === 1) and.push(clauses[0]);
    else if (clauses.length > 1) and.push({ OR: clauses });
  }

  if (query.groupId === 'none') and.push({ groupId: null });
  else if (query.groupId) and.push({ groupId: query.groupId });

  // A vehicle that never reported is "older than anything": it passes seenFrom, not seenTo.
  if (query.seenFromSeconds !== undefined) {
    and.push({ OR: [{ lastPositionAt: null }, { lastPositionAt: { lte: new Date(ctx.now.getTime() - query.seenFromSeconds * SECOND_MS) } }] });
  }
  if (query.seenToSeconds !== undefined) {
    and.push({ lastPositionAt: { gte: new Date(ctx.now.getTime() - query.seenToSeconds * SECOND_MS) } });
  }

  // The platform's last-contact fields, in minutes: online keeps recent contact,
  // offline keeps old contact, and sending both narrows to the vehicles that are both.
  const minutesAgo = (minutes: number) => new Date(ctx.now.getTime() - minutes * MINUTE_MS);
  if (query.online !== undefined) and.push({ lastPositionAt: { gte: minutesAgo(query.online) } });
  if (query.offline !== undefined) {
    // A vehicle that never reported counts as contacted long ago.
    and.push({ OR: [{ lastPositionAt: null }, { lastPositionAt: { lte: minutesAgo(query.offline) } }] });
  }

  const text = query.q?.trim();
  if (text) {
    and.push({
      OR: [
        { name: { contains: text, mode: 'insensitive' } },
        { plate: { contains: text, mode: 'insensitive' } },
        { ownerName: { contains: text, mode: 'insensitive' } },
        { devices: { some: { imei: { contains: text } } } },
      ],
    });
  }

  return and.length ? { AND: and } : {};
}

/** Default order stays name-ascending, the order the map list always had. */
export function buildVehicleOrder(
  sort?: string,
  dir?: 'asc' | 'desc',
): Prisma.VehicleOrderByWithRelationInput {
  const direction = dir ?? 'asc';
  switch (sort) {
    case 'plate': return { plate: direction };
    case 'speedKmh': return { lastSpeedKmh: direction };
    case 'lastSeen': return { lastPositionAt: direction };
    case 'simExpires': return { simExpiresAt: direction };
    case 'group': return { group: { name: direction } };
    default: return { name: direction };
  }
}

export const SORT_KEYS = TABLE_SORTS;
