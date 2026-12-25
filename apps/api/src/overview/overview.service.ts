import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@awcit/db';
import { ALERT_RULE_TYPE_CODES } from '@awcit/core';
import { PrismaService } from '../common/prisma.service';
import { apiConfig } from '../config/api.config';
import { Actor, vehicleScope } from '../common/vehicle-scope';
import { stateOption } from '../vehicles/status-options';
import { bucketKey, isOverviewPeriod, overviewWindow, startOfDayInZone, type OverviewPeriod } from './overview.period';

/**
 * The summary screen's numbers, read from the tables the rest of the app already writes:
 * vehicles and their devices, alerts, tasks and trips. Nothing here is stored for the screen.
 *
 * Every card answers one call, the way the reference platform's own screen does, so changing one
 * card's period refetches that card alone.
 */
export interface OverviewCardAnswer {
  card: string;
  period: OverviewPeriod | null;
  /** The periods this card offers; empty when the card has no period filter. */
  periods: OverviewPeriod[];
  data: unknown;
}

/** The alert types this system can raise: the twenty the rules screen offers, in the platform's own
 * order. Read from core, so a type added to the rules cannot go missing from this card. */
export const ALERT_ORDER = ALERT_RULE_TYPE_CODES;
/** The task states, in the reference's row order. */
export const TASK_ORDER = ['new', 'in_progress', 'done', 'failed'] as const;
/** The device rows, in the reference's order: the total first, then the four states. */
export const DEVICE_ROWS = ['total', 'online', 'offline', 'never_connected', 'expired'] as const;

const CARDS = new Set([
  'device_activity', 'latest_events', 'device_status_counts', 'latest_tasks', 'device_distance',
]);
/** A card with no period of its own is read over the week, which is the reference's default. */
const NO_PERIOD = new Set(['device_activity', 'device_status_counts']);

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

@Injectable()
export class OverviewService {
  constructor(private readonly prisma: PrismaService) {}

  async card(name: string, period: string | undefined, actor: Actor | undefined, tz: string): Promise<OverviewCardAnswer> {
    if (!CARDS.has(name)) throw new BadRequestException(`unknown summary card: ${name}`);
    if (period !== undefined && !isOverviewPeriod(period)) throw new BadRequestException(`unknown period: ${period}`);
    const wanted: OverviewPeriod = isOverviewPeriod(period) ? period : 'week';
    const scope = await vehicleScope(this.prisma, actor);
    const now = new Date();
    const win = overviewWindow(wanted, now, tz);
    const offered: OverviewPeriod[] = NO_PERIOD.has(name) ? [] : ['day', 'week', 'month'];
    const answer = (data: unknown): OverviewCardAnswer => ({ card: name, period: NO_PERIOD.has(name) ? null : wanted, periods: offered, data });

    switch (name) {
      case 'device_activity': return answer(await this.activity(scope, now, tz));
      case 'device_status_counts': return answer(await this.statusCounts(scope, now, tz));
      case 'latest_events': return answer(await this.alertCounts(scope, win.from, win.to));
      case 'latest_tasks': return answer(await this.taskCounts(scope, win.from, win.to));
      case 'device_distance': return answer(await this.distance(scope, win.from, win.to, win.buckets, tz, win.unit));
      default: throw new BadRequestException(`unknown summary card: ${name}`);
    }
  }

  /** The context the vehicle states are measured against, the same one the vehicles screen uses. */
  private context(now: Date, tz: string) {
    return {
      offlineCutoff: new Date(now.getTime() - apiConfig.offlineAfterSeconds * 1000),
      presenceCutoff: new Date(now.getTime() - apiConfig.presenceSeconds * 1000),
      today: startOfDayInZone(now, tz),
    };
  }

  private scoped(scope: string[] | null): Prisma.VehicleWhereInput {
    return scope === null ? {} : { id: { in: scope } };
  }

  private async count(scope: string[] | null, extra: Prisma.VehicleWhereInput): Promise<number> {
    return this.prisma.vehicle.count({ where: { AND: [this.scoped(scope), extra] } });
  }

  /** Connected and not, which is what the doughnut draws. */
  private async activity(scope: string[] | null, now: Date, tz: string) {
    const ctx = this.context(now, tz);
    const online = await this.count(scope, stateOption('online')!.prisma!(ctx));
    const offline = await this.count(scope, stateOption('offline')!.prisma!(ctx));
    return { statuses: [{ key: 'online', count: online }, { key: 'offline', count: offline }] };
  }

  /** The five rows of the devices card. «أبدا متصل» is a device that has never reported at all. */
  private async statusCounts(scope: string[] | null, now: Date, tz: string) {
    const ctx = this.context(now, tz);
    const neverConnected: Prisma.VehicleWhereInput = {
      lastPositionAt: null,
      devices: { none: { lastSeenAt: { not: null } } },
    };
    const values = await Promise.all(DEVICE_ROWS.map((key) => {
      if (key === 'total') return this.count(scope, {});
      if (key === 'never_connected') return this.count(scope, neverConnected);
      return this.count(scope, stateOption(key)!.prisma!(ctx));
    }));
    return { rows: DEVICE_ROWS.map((key, i) => ({ key, count: values[i] })) };
  }

  /** Alerts raised in the window, one row per type this system can actually raise. */
  private async alertCounts(scope: string[] | null, from: Date, to: Date) {
    const grouped = await this.prisma.alert.groupBy({
      by: ['type'],
      where: {
        occurredAt: { gte: from, lt: to },
        ...(scope === null ? {} : { vehicleId: { in: scope } }),
      },
      _count: { _all: true },
    });
    const byType = new Map(grouped.map((g) => [g.type as string, g._count._all]));
    return { alerts: ALERT_ORDER.map((type) => ({ type, count: byType.get(type) ?? 0 })) };
  }

  /** Tasks opened in the window, one row per state. */
  private async taskCounts(scope: string[] | null, from: Date, to: Date) {
    const grouped = await this.prisma.task.groupBy({
      by: ['status'],
      where: { createdAt: { gte: from, lt: to }, ...(scope === null ? {} : { vehicleId: { in: scope } }) },
      _count: { _all: true },
    });
    const byStatus = new Map(grouped.map((g) => [g.status, g._count._all]));
    return { tasks: TASK_ORDER.map((status) => ({ status, count: byStatus.get(status) ?? 0 })) };
  }

  /**
   * Kilometres per vehicle per bucket, over trips that started in the window. A vehicle with no trip
   * in the window is left out rather than drawn as a row of zeros.
   */
  private async distance(
    scope: string[] | null, from: Date, to: Date,
    buckets: { start: string; end: string }[], tz: string, unit: 'hour' | 'day',
  ) {
    const scopeFilter = scope === null
      ? Prisma.empty
      : scope.length === 0
        ? Prisma.sql`AND false`
        : Prisma.sql`AND t.vehicle_id = ANY(ARRAY[${Prisma.join(scope.map((id) => Prisma.sql`${id}::uuid`))}])`;
    const rows = await this.prisma.$queryRaw<{ vehicleId: string; bucket: string; distanceM: number }[]>(Prisma.sql`
      SELECT t.vehicle_id::text AS "vehicleId",
             to_char(date_trunc(${unit}, t.started_at AT TIME ZONE ${tz}),
                     ${unit === 'day' ? 'YYYY-MM-DD' : 'YYYY-MM-DD"T"HH24'}) AS bucket,
             COALESCE(sum(t.distance_m), 0)::float8 AS "distanceM"
      FROM trips t
      WHERE t.started_at >= ${from} AND t.started_at < ${to} ${scopeFilter}
      GROUP BY 1, 2
    `);
    if (rows.length === 0) return { buckets: buckets.map((b) => bucketKey(new Date(b.start), tz, unit)), series: [] };

    const ids = [...new Set(rows.map((r) => r.vehicleId))];
    const vehicles = await this.prisma.vehicle.findMany({
      where: { id: { in: ids } }, select: { id: true, name: true, plate: true },
    });
    const names = new Map(vehicles.map((v) => [v.id, v.plate ? `${v.name} ${v.plate}` : v.name]));
    const keys = buckets.map((b) => bucketKey(new Date(b.start), tz, unit));
    const index = new Map(keys.map((k, i) => [k, i]));
    const series = new Map<string, number[]>();
    for (const row of rows) {
      const list = series.get(row.vehicleId) ?? keys.map(() => 0);
      const at = index.get(row.bucket);
      if (at !== undefined) list[at] += row.distanceM / 1000;
      series.set(row.vehicleId, list);
    }
    return {
      buckets: keys,
      series: [...series.entries()]
        .map(([vehicleId, values]) => ({
          vehicleId,
          name: names.get(vehicleId) ?? vehicleId,
          values: values.map((v) => Math.round(v * 100) / 100),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    };
  }
}
