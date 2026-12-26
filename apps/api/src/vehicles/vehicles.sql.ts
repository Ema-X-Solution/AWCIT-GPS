import { Prisma } from '@awcit/db';
import { MOVING_SPEED_KMH } from '../common/vehicle-status';
import { StatusContext, stateOption } from './status-options';
import { MAX_EXPORT_ROWS, VehicleExportQuery, VehicleFilterQuery, VehicleTableQuery } from './vehicles.query';

export interface QueryContext extends StatusContext {
  now: Date;
  /** The vehicles this account may see: null for an admin (all of them), [] for an account with none. */
  scope?: string[] | null;
}

/**
 * Every row of the table, with the status computed once in SQL in the same precedence
 * as common/vehicle-status.ts: device off, then SIM expired, then no contact.
 * The vehicle's device is its oldest one, which is what the row shows.
 */
function baseCte(ctx: QueryContext): Prisma.Sql {
  return Prisma.sql`
WITH device_state AS (
  SELECT v.id AS vehicle_id,
         EXISTS (SELECT 1 FROM devices d WHERE d.vehicle_id = v.id) AS has_device,
         EXISTS (SELECT 1 FROM devices d WHERE d.vehicle_id = v.id AND d.enabled) AS device_enabled
  FROM vehicles v
),
rows AS (
  SELECT v.id, v.name, v.plate, v.type,
         v.speed_limit_kmh   AS "speedLimitKmh",
         v.last_lat          AS lat,
         v.last_lon          AS lon,
         v.last_speed_kmh    AS "speedKmh",
         v.last_heading      AS heading,
         v.ignition,
         v.last_position_at  AS "lastPositionAt",
         v.last_address      AS address,
         v.sim_expires_at    AS "simExpiresAt",
         v.sim_activated_at  AS "simActivatedAt",
         v.owner_name        AS "ownerName",
         v.registration_no   AS "registrationNo",
         v.vin, v.phone, v.notes, v.comment,
         v.created_at        AS "createdAt",
         v.group_id          AS "groupId",
         g.name              AS "groupName",
         v.last_attributes -> 'batteryLevelPct' AS "batteryJson",
         v.last_attributes          AS "lastAttributes",
         ps.satellites              AS "satellites",
         coalesce(d.imei, v.electron_unit_id) AS imei, d.model, d.protocol,
         d.last_seen_at      AS "lastSeenAt",
         s.has_device     AS "hasDevice",
         s.device_enabled AS "deviceEnabled",
         coalesce(v.last_speed_kmh, 0) AS speed,
         (EXISTS (SELECT 1 FROM devices dd WHERE dd.vehicle_id = v.id AND dd.last_seen_at >= ${ctx.presenceCutoff})
          OR (NOT EXISTS (SELECT 1 FROM devices dh WHERE dh.vehicle_id = v.id AND dh.last_seen_at IS NOT NULL)
              AND v.last_position_at IS NOT NULL AND v.last_position_at >= ${ctx.offlineCutoff})) AS online,
         (v.sim_expires_at IS NOT NULL AND v.sim_expires_at <= ${ctx.today}) AS "isExpired",
         (NOT s.has_device OR s.device_enabled) AS active,
         (v.last_attributes ->> 'movement') = 'true' AS movement,
         CASE
           WHEN s.has_device AND NOT s.device_enabled THEN 'disabled'
           WHEN v.sim_expires_at IS NOT NULL AND v.sim_expires_at <= ${ctx.today} THEN 'expired'
           WHEN v.last_position_at IS NULL OR v.last_position_at < ${ctx.offlineCutoff} THEN 'offline'
           WHEN coalesce(v.last_speed_kmh, 0) > ${MOVING_SPEED_KMH} THEN 'moving'
           WHEN v.ignition IS TRUE THEN 'idle'
           ELSE 'stopped'
         END AS status
  FROM vehicles v
  JOIN device_state s ON s.vehicle_id = v.id
  LEFT JOIN vehicle_groups g ON g.id = v.group_id
  LEFT JOIN LATERAL (
    SELECT imei, model, protocol, last_seen_at
    FROM devices WHERE vehicle_id = v.id
    ORDER BY created_at, id LIMIT 1
  ) d ON true
  -- The satellites of the newest stored position: the card shows the fix quality, and the count
  -- lives on the position row, not on the vehicle.
  LEFT JOIN LATERAL (
    SELECT p.satellites FROM positions p
    WHERE p.vehicle_id = v.id
    ORDER BY p.ts DESC LIMIT 1
  ) ps ON true
),
base AS (
  SELECT rows.*,
         CASE status
           WHEN 'disabled' THEN 1 WHEN 'expired' THEN 2 WHEN 'offline' THEN 3
           WHEN 'moving' THEN 4 WHEN 'idle' THEN 5 ELSE 6
         END AS status_rank
  FROM rows
)`;
}

/** Sort key to column; anything outside the whitelist falls back to the name. */
const SORT_COLUMNS: Record<string, Prisma.Sql> = {
  name: Prisma.sql`"name"`,
  plate: Prisma.sql`"plate"`,
  status: Prisma.sql`"status_rank"`,
  speedKmh: Prisma.sql`"speedKmh"`,
  lastSeen: Prisma.sql`"lastPositionAt"`,
  simExpires: Prisma.sql`"simExpiresAt"`,
  group: Prisma.sql`"groupName"`,
  imei: Prisma.sql`"imei"`,
};

function whereClause(query: VehicleFilterQuery, ctx: QueryContext): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`TRUE`];

  // The account's own vehicles, before any filter: a customer's table never counts another's rows.
  if (ctx.scope !== undefined && ctx.scope !== null) {
    parts.push(ctx.scope.length ? Prisma.sql`"id" = ANY(${ctx.scope}::uuid[])` : Prisma.sql`FALSE`);
  }

  if (query.state?.length) {
    // The selected options are OR-ed: a vehicle matches the filter if it meets any of them.
    const clauses = query.state.map((key) => stateOption(key)?.sql?.(ctx)).filter(Boolean) as Prisma.Sql[];
    if (clauses.length) parts.push(Prisma.sql`(${Prisma.join(clauses, ' OR ')})`);
  }
  // Seconds since the last position; a vehicle that never reported counts as infinitely old.
  const age = Prisma.sql`coalesce(EXTRACT(EPOCH FROM (${ctx.now.toISOString()}::timestamptz - "lastPositionAt")), 1e9)`;
  if (query.seenFromSeconds !== undefined) parts.push(Prisma.sql`${age} >= ${query.seenFromSeconds}`);
  if (query.seenToSeconds !== undefined) parts.push(Prisma.sql`${age} <= ${query.seenToSeconds}`);
  // The platform's last-contact fields, in minutes, AND-ed with everything else.
  const minutesAgo = (minutes: number) => new Date(ctx.now.getTime() - minutes * 60_000);
  if (query.online !== undefined) parts.push(Prisma.sql`"lastPositionAt" >= ${minutesAgo(query.online).toISOString()}::timestamptz`);
  if (query.offline !== undefined) {
    parts.push(Prisma.sql`("lastPositionAt" IS NULL OR "lastPositionAt" <= ${minutesAgo(query.offline).toISOString()}::timestamptz)`);
  }

  if (query.groupId === 'none') parts.push(Prisma.sql`"groupId" IS NULL`);
  else if (query.groupId) parts.push(Prisma.sql`"groupId" = ${query.groupId}::uuid`);

  const text = query.q?.trim();
  if (text) {
    const like = `%${text}%`;
    parts.push(Prisma.sql`("name" ILIKE ${like} OR "plate" ILIKE ${like} OR "imei" ILIKE ${like} OR "ownerName" ILIKE ${like})`);
  }
  return Prisma.join(parts, ' AND ');
}

function orderClause(sort: string, dir: 'asc' | 'desc'): Prisma.Sql {
  const column = SORT_COLUMNS[sort] ?? SORT_COLUMNS.name;
  const direction = Prisma.raw(dir === 'desc' ? 'DESC' : 'ASC');
  // id breaks ties so paging never repeats or drops a row; NULLS LAST keeps blank values at the bottom.
  return Prisma.sql`ORDER BY ${column} ${direction} NULLS LAST, "id" ASC`;
}

/** One page of the table. total comes from the same statement, so it matches the rows. */
export function tableRowsSql(query: VehicleTableQuery, ctx: QueryContext): Prisma.Sql {
  const offset = (query.page - 1) * query.pageSize;
  return Prisma.sql`${baseCte(ctx)}
SELECT *, count(*) OVER() AS total FROM base
WHERE ${whereClause(query, ctx)}
${orderClause(query.sort, query.dir)}
LIMIT ${query.pageSize} OFFSET ${offset}`;
}

/** Every row the filter matches, capped one above the export limit so the caller can refuse. */
export function exportRowsSql(query: VehicleExportQuery, ctx: QueryContext): Prisma.Sql {
  return Prisma.sql`${baseCte(ctx)}
SELECT * FROM base
WHERE ${whereClause(query, ctx)}
${orderClause(query.sort, query.dir)}
LIMIT ${MAX_EXPORT_ROWS + 1}`;
}

/** How many vehicles of each group pass the filter, for the grouped list beside the map. */
export function groupMatchCountsSql(query: VehicleFilterQuery, ctx: QueryContext): Prisma.Sql {
  return Prisma.sql`${baseCte(ctx)}
SELECT "groupId", count(*)::int AS count FROM base
WHERE ${whereClause(query, ctx)}
GROUP BY "groupId"`;
}

/** Used only when a page comes back empty, so the UI still knows how many rows exist. */
export function countRowsSql(query: VehicleFilterQuery, ctx: QueryContext): Prisma.Sql {
  return Prisma.sql`${baseCte(ctx)}
SELECT count(*)::int AS total FROM base
WHERE ${whereClause(query, ctx)}`;
}
