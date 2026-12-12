import { BadRequestException, Controller, Get, Query, Req } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { PrismaService } from '../common/prisma.service';

/** The signed-in account, set by the auth guard. */
type Authed = { user: Actor };

function isoDate(value: string | undefined, name: string): Date {
  if (!value) throw new BadRequestException(`${name} is required`);
  const d = new Date(value);
  if (isNaN(d.getTime())) throw new BadRequestException(`${name} must be an ISO date`);
  return d;
}

/** A timezone the database understands, or UTC when the caller sent something else. */
function zone(value: string | undefined): string {
  if (!value) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return 'UTC';
  }
}

/** One row of the daily summary: a vehicle on one local day. */
export interface DailySummaryRow {
  vehicleId: string; day: string; trips: number; distanceM: number;
  maxSpeedKmh: number; driveMinutes: number; stopMinutes: number;
}

/**
 * Report totals, added up in the database. The reports page used to fetch every trip of every
 * vehicle and total them in the browser, so a busy fleet quietly lost rows once the page limit was
 * reached. Days are cut in the caller's timezone, the same way the page used to group them.
 */
@Controller('reports')
export class ReportsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('summary')
  async summary(
    @Req() req: Authed,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('vehicleId') vehicleId?: string,
    @Query('tz') tz?: string,
  ): Promise<DailySummaryRow[]> {
    const f = isoDate(from, 'from');
    const t = isoDate(to, 'to');
    if (t < f) throw new BadRequestException('to must not be before from');

    const scope = await vehicleScope(this.prisma, req.user);
    // A vehicle outside this account's scope is answered as missing, like every other route.
    if (vehicleId && vehicleId !== 'all' && scope !== null && !scope.includes(vehicleId)) return [];
    const only = vehicleId && vehicleId !== 'all' ? vehicleId : null;
    if (!only && scope !== null && scope.length === 0) return [];

    const filter = only
      ? Prisma.sql`AND t.vehicle_id = ${only}::uuid`
      : scope === null
        ? Prisma.empty
        : Prisma.sql`AND t.vehicle_id = ANY(ARRAY[${Prisma.join(scope.map((id) => Prisma.sql`${id}::uuid`))}])`;

    const rows = await this.prisma.$queryRaw<DailySummaryRow[]>(Prisma.sql`
      WITH scoped AS (
        SELECT t.vehicle_id, t.started_at,
               COALESCE(t.ended_at, t.last_moving_at) AS ended_at,
               t.ended_at AS closed_at,
               t.distance_m, t.max_speed_kmh,
               lead(t.started_at) OVER (PARTITION BY t.vehicle_id ORDER BY t.started_at) AS next_start
        FROM trips t
        WHERE t.started_at >= ${f.toISOString()}::timestamptz AND t.started_at <= ${t.toISOString()}::timestamptz ${filter}
      ),
      drive AS (
        SELECT vehicle_id,
               (started_at AT TIME ZONE ${zone(tz)})::date AS day,
               count(*)::int AS trips,
               COALESCE(sum(distance_m), 0)::float8 AS distance_m,
               COALESCE(max(max_speed_kmh), 0)::float8 AS max_speed_kmh,
               sum(GREATEST(1, round(EXTRACT(EPOCH FROM (COALESCE(ended_at, ${t.toISOString()}::timestamptz) - started_at)) / 60)))::int AS drive_minutes
        FROM scoped
        GROUP BY 1, 2
      ),
      -- A stop is the gap between the end of a closed trip and the start of the next one, cut at the
      -- end of the range, exactly as the page used to build it in the browser.
      gaps AS (
        SELECT vehicle_id, ended_at AS stop_start, LEAST(COALESCE(next_start, ${t.toISOString()}::timestamptz), ${t.toISOString()}::timestamptz) AS stop_end
        FROM scoped
        WHERE closed_at IS NOT NULL AND ended_at IS NOT NULL AND COALESCE(next_start, ${t.toISOString()}::timestamptz) > ended_at
      ),
      stop_days AS (
        SELECT vehicle_id, day, round(seconds / 60)::int AS minutes
        FROM (
          SELECT g.vehicle_id, d::date AS day,
                 sum(EXTRACT(EPOCH FROM (
                   LEAST(g.stop_end, (d + interval '1 day') AT TIME ZONE ${zone(tz)})
                   - GREATEST(g.stop_start, d AT TIME ZONE ${zone(tz)})
                 ))) AS seconds
          FROM gaps g
          CROSS JOIN LATERAL generate_series(
            date_trunc('day', g.stop_start AT TIME ZONE ${zone(tz)}),
            date_trunc('day', g.stop_end AT TIME ZONE ${zone(tz)}),
            interval '1 day'
          ) AS d
          GROUP BY 1, 2
        ) slices
        WHERE round(seconds / 60) >= 1
      )
      SELECT COALESCE(d.vehicle_id, s.vehicle_id)::text AS "vehicleId",
             to_char(COALESCE(d.day, s.day), 'YYYY-MM-DD') AS day,
             COALESCE(d.trips, 0) AS trips,
             COALESCE(d.distance_m, 0) AS "distanceM",
             COALESCE(d.max_speed_kmh, 0) AS "maxSpeedKmh",
             COALESCE(d.drive_minutes, 0) AS "driveMinutes",
             COALESCE(s.minutes, 0) AS "stopMinutes"
      FROM drive d
      FULL OUTER JOIN stop_days s ON s.vehicle_id = d.vehicle_id AND s.day = d.day
      ORDER BY day DESC, "vehicleId"
    `);
    return rows;
  }
}
