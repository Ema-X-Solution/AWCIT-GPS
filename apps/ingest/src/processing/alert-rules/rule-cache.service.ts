/**
 * The rules the engine evaluates, kept per vehicle.
 *
 * The hot path runs on every position, so it must not read `alert_rules` per position, or even per
 * batch: the rules for a vehicle are loaded once, kept for a short TTL, and dropped the moment the
 * operator changes anything. A change reaches this cache two ways, so a rule the operator switches off
 * stops firing in seconds and does not wait out the TTL:
 *
 *   - a Postgres trigger on `alert_rules`, `alert_rule_devices` and `alert_rule_zones` raises
 *     `pg_notify('alert_rules_changed')` (migration 0059), and this service LISTENs to it;
 *   - and the TTL, for the case where the listener is down, restarts, or the process never got a
 *     connection.
 *
 * Only enabled rules are loaded, and only the ones that watch this vehicle or the whole fleet: a rule
 * with no row in `alert_rule_devices` watches every vehicle, which is what the platform's empty device
 * list means.
 */
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { AlertRuleType, RuleParams, RuleSchedule } from '@awcit/core';
import { PrismaService } from '../../persistence/prisma.service';
import { fenceFromRow, FenceRow } from '../geofence-detector';
import { RulePoi, RuleSpec, RuleZone } from './rule-engine';

/** The little of a Postgres client this file uses, so `pg` need not be a declared dependency here. */
interface ListenClient {
  on(event: 'notification' | 'error' | 'end', cb: () => void): void;
  connect(): Promise<void>;
  query(sql: string): Promise<unknown>;
  end(): Promise<void>;
  connection?: { stream?: { unref?: () => void } };
}

/** How long a vehicle's rules are kept when no change notification arrives. */
const TTL_MS = Number(process.env.ALERT_RULES_TTL_MS ?? 30_000);
/** How long a distance rule's period total is reused before the trips are summed again. */
const DISTANCE_TTL_MS = Number(process.env.ALERT_DISTANCE_TTL_MS ?? 5 * 60_000);
const LISTEN_ENABLED = process.env.ALERT_RULES_LISTEN !== '0';

/** What the engine needs for one vehicle: its rules, and what the fixed checks must stand down on. */
export interface VehicleRules {
  rules: RuleSpec[];
  /** An enabled overspeed rule watches this vehicle, so the vehicle's own limit is not a second rule. */
  overspeedRule: boolean;
  /** The zones an enabled geofence rule watches, and which crossing it raises. */
  zones: Map<string, { enter: boolean; exit: boolean }>;
}

const EMPTY: VehicleRules = { rules: [], overspeedRule: false, zones: new Map() };

/** The types the engine can decide from positions. The rest are reported, never faked. */
const POSITION_TYPES: ReadonlySet<AlertRuleType> = new Set<AlertRuleType>([
  'overspeed', 'stop_duration', 'move_duration', 'ignition_duration', 'idle_duration',
  'ignition_change', 'movement_start', 'geofence_enter', 'geofence_exit', 'geofence_both',
  'poi_stop_duration', 'poi_idle_duration', 'distance',
]);

@Injectable()
export class AlertRuleCache implements OnModuleDestroy {
  private readonly log = new Logger(AlertRuleCache.name);
  private readonly vehicles = new Map<string, { at: number; value: VehicleRules }>();
  private readonly distances = new Map<string, { at: number; meters: number }>();
  private pois?: { at: number; rows: Map<string, RulePoi> };
  private client?: ListenClient;
  private stopped = false;

  constructor(private readonly prisma: PrismaService) {}

  /** The rules that apply to one vehicle, from the cache or from the database. */
  async forVehicle(vehicleId: string): Promise<VehicleRules> {
    const cached = this.vehicles.get(vehicleId);
    if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
    const value = await this.load(vehicleId);
    this.vehicles.set(vehicleId, { at: Date.now(), value });
    return value;
  }

  /** Drops every cached rule set: what a change to any rule means, since a fleet-wide rule touches all. */
  invalidateAll(): void {
    this.vehicles.clear();
    this.pois = undefined;
  }

  /** Drops one vehicle's rules and its distance totals (used by tests and by a rule change on one car). */
  forget(vehicleId: string): void {
    this.vehicles.delete(vehicleId);
    for (const key of this.distances.keys()) if (key.startsWith(`${vehicleId}:`)) this.distances.delete(key);
  }

  /**
   * The distance a vehicle covered over the last `days`, from the trips the ingest already writes.
   * Cached, because a distance rule asks on every position and the sum is the same for minutes.
   */
  async periodDistanceM(vehicleId: string, days: number): Promise<number> {
    const key = `${vehicleId}:${days}`;
    const cached = this.distances.get(key);
    if (cached && Date.now() - cached.at < DISTANCE_TTL_MS) return cached.meters;
    const since = new Date(Date.now() - days * 24 * 60 * 60_000);
    const sum = await this.prisma.trip.aggregate({
      where: { vehicleId, startedAt: { gte: since } },
      _sum: { distanceM: true },
    });
    const meters = sum._sum.distanceM ?? 0;
    this.distances.set(key, { at: Date.now(), meters });
    return meters;
  }

  /** Starts listening for rule changes. Best effort: without it the TTL still applies. */
  startListening(): void {
    if (!LISTEN_ENABLED || this.stopped || this.client) return;
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) return;
    void this.listen(connectionString);
  }

  private async listen(connectionString: string): Promise<void> {
    const Client = clientFactory();
    if (!Client) return;
    try {
      const client = new Client({ connectionString });
      client.on('notification', () => this.invalidateAll());
      client.on('error', () => this.reconnect());
      client.on('end', () => this.reconnect());
      await client.connect();
      await client.query('LISTEN alert_rules_changed');
      this.client = client;
      // The listener must not be the reason a process stays alive (tests and short-lived workers).
      client.connection?.stream?.unref?.();
    } catch (err) {
      this.log.warn(`Rule change listener is not connected (${(err as Error).message}); the TTL still applies`);
      this.reconnect();
    }
  }

  private reconnect(): void {
    if (this.stopped) return;
    this.client = undefined;
    const timer = setTimeout(() => this.startListening(), 3000);
    (timer as unknown as { unref?: () => void }).unref?.();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    await this.client?.end().catch(() => undefined);
    this.client = undefined;
  }

  /** One read of the rules that apply to a vehicle, with its zones and points resolved. */
  private async load(vehicleId: string): Promise<VehicleRules> {
    const rows = await this.prisma.alertRule.findMany({
      where: { enabled: true, OR: [{ devices: { none: {} } }, { devices: { some: { vehicleId } } }] },
      include: { zones: { include: { geofence: true } } },
    });
    if (rows.length === 0) return EMPTY;

    const zoneRows = new Map<string, FenceRow & { name: string }>();
    for (const row of rows) {
      for (const link of row.zones) zoneRows.set(link.geofence.id, link.geofence);
    }
    // A geofence rule keeps its zones in its own parameters as well as in the join table. A rule saved
    // before the join table was written has only the parameter, so those ids are read too.
    const missing = new Set<string>();
    for (const row of rows) {
      const listed = (row.params as RuleParams | null)?.zoneIds;
      if (Array.isArray(listed)) for (const id of listed) if (typeof id === 'string' && !zoneRows.has(id)) missing.add(id);
    }
    if (missing.size) {
      const extra = await this.prisma.geofence.findMany({ where: { id: { in: [...missing] } } });
      for (const zone of extra) zoneRows.set(zone.id, zone);
    }

    const pois = await this.pointsOfInterest(rows);
    const rules: RuleSpec[] = [];
    const zones = new Map<string, { enter: boolean; exit: boolean }>();
    let overspeedRule = false;

    for (const row of rows) {
      const type = row.type as AlertRuleType;
      if (!POSITION_TYPES.has(type)) continue;
      const params = (row.params ?? {}) as RuleParams;
      const spec: RuleSpec = {
        id: row.id,
        name: row.name,
        type,
        params,
        scheduleEnabled: row.scheduleEnabled,
        schedule: (row.schedule ?? null) as RuleSchedule | null,
        zones: zonesOf(row.zones.map((z) => z.geofence.id), params, zoneRows),
        pois: poisOf(params, pois),
      };
      // A geofence rule with no zone it can read watches nothing; loading it would only cost a loop.
      if (isGeofence(type) && spec.zones.length === 0) continue;
      rules.push(spec);
      if (type === 'overspeed') overspeedRule = true;
      for (const zone of spec.zones) {
        const current = zones.get(zone.id) ?? { enter: false, exit: false };
        zones.set(zone.id, {
          enter: current.enter || type === 'geofence_enter' || type === 'geofence_both',
          exit: current.exit || type === 'geofence_exit' || type === 'geofence_both',
        });
      }
    }
    return { rules, overspeedRule, zones };
  }

  /** Every landmark the rules of this load point at, read once and kept for the TTL. */
  private async pointsOfInterest(rows: Array<{ params: unknown }>): Promise<Map<string, RulePoi>> {
    const cached = this.pois;
    if (cached && Date.now() - cached.at < TTL_MS) return cached.rows;
    const wanted = new Set<string>();
    for (const row of rows) {
      const ids = (row.params as RuleParams | null)?.poiIds;
      if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') wanted.add(id);
    }
    const found = wanted.size
      ? await this.prisma.landmark.findMany({ where: { id: { in: [...wanted] } }, select: { id: true, name: true, lat: true, lon: true } })
      : [];
    const table = new Map(found.map((p) => [p.id, p]));
    this.pois = { at: Date.now(), rows: table };
    return table;
  }
}

/** A rule's zones, resolved from the join table first and from its own parameters second. */
function zonesOf(linked: string[], params: RuleParams, rows: Map<string, FenceRow & { name: string }>): RuleZone[] {
  const ids = new Set<string>(linked);
  const listed = params.zoneIds;
  if (Array.isArray(listed)) for (const id of listed) if (typeof id === 'string') ids.add(id);
  const out: RuleZone[] = [];
  for (const id of ids) {
    const row = rows.get(id);
    if (!row) continue;
    const fence = fenceFromRow(row);
    if (fence) out.push({ id, name: row.name, fence });
  }
  return out;
}

/** The rule's points of interest, resolved from the landmarks table. */
function poisOf(params: RuleParams, table: Map<string, RulePoi>): RulePoi[] {
  const ids = params.poiIds;
  if (!Array.isArray(ids)) return [];
  return ids
    .filter((id): id is string => typeof id === 'string')
    .map((id) => table.get(id))
    .filter((p): p is RulePoi => p !== undefined);
}

function isGeofence(type: AlertRuleType): boolean {
  return type === 'geofence_enter' || type === 'geofence_exit' || type === 'geofence_both';
}

/**
 * `pg` is already installed for the driver Prisma 7 runs on (`@prisma/adapter-pg`), so the client is
 * present without this workspace declaring it, and the import stays guarded: a build that drops it runs
 * on the TTL alone instead of failing to boot. Declaring it in this workspace is the tidier follow-up.
 */
function clientFactory(): (new (options: { connectionString: string }) => ListenClient) | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('pg') as { Client?: new (options: { connectionString: string }) => ListenClient };
    return mod.Client ?? null;
  } catch {
    return null;
  }
}
