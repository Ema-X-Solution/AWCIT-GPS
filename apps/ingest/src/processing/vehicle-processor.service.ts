import { Injectable, Logger } from '@nestjs/common';
import { NormalizedPosition } from '@awcit/core';
import { PrismaService } from '../persistence/prisma.service';
import { AlertPublisher } from './alert-publisher.service';
import { AlertRuleEngine } from './alert-rules/rule-engine.service';
import { fixedCheckCoverage, Sample } from './alert-rules/rule-engine';
import { ingestConfig } from '../config/ingest.config';
import { TripStore } from './trip-store.service';
import { detectGeofence, Fence, FenceRow, fenceFromRow } from './geofence-detector';
import { alertMessage } from './alert-rules/messages';
import { checkOverspeed, emptyOverspeedState, OverspeedState } from './overspeed-detector';
import { advanceTrip, Point } from './trip-tracker';
import { Rules, rules as defaultRules } from './rules.config';

const CACHE_MS = 30_000;

interface VehicleConfig {
  /** The vehicle's own limit, or null for a vehicle that has none: the overspeed rule is skipped. */
  speedLimitKmh: number | null;
  /** Accuracy tab: the speed above which the vehicle counts as moving, for this vehicle. */
  minMoveSpeedKmh: number;
  /** Accuracy tab: 'gps' decides movement by speed, 'ignition' by the ignition bit. */
  detectMoveBy: string;
  /** Accuracy tab: validate the position from the average speed instead of one reading. */
  validByAvgSpeed: boolean;
  fences: Array<Fence & { inside: boolean | null; linked: boolean }>;
  loadedAt: number;
}

/** How many readings the average-speed rule looks back over. */
const AVG_WINDOW = 3;

/** Runs trips, overspeed and geofence rules on new records for one vehicle. */
@Injectable()
export class VehicleProcessor {
  private readonly log = new Logger(VehicleProcessor.name);
  /** The last few speeds per vehicle, for the average-speed rule of the accuracy tab. */
  private readonly recentSpeeds = new Map<string, number[]>();
  private readonly configs = new Map<string, VehicleConfig>();
  /** Vehicles whose fixed overspeed check has already been reported as standing down, so it logs once. */
  private readonly standingDown = new Set<string>();

  /** The batch still running per vehicle, so the next one waits for it. */
  private readonly queues = new Map<string, Promise<void>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly trips: TripStore,
    private readonly alerts: AlertPublisher,
    private readonly ruleEngine: AlertRuleEngine,
  ) {}

  /** Forget cached limits and geofences (used by tests; the cache also expires by itself). */
  clearCache(): void { this.configs.clear(); this.recentSpeeds.clear(); }

  /**
   * Runs the rules for one batch, one batch at a time per vehicle. Two devices on the same vehicle
   * (or two packets that arrive together) must not interleave: the trip state they read and write is
   * a single in-memory object, and an interleaved pair can open the same trip twice.
   */
  async process(vehicleId: string, records: NormalizedPosition[]): Promise<void> {
    const previous = this.queues.get(vehicleId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.runRules(vehicleId, records));
    this.queues.set(vehicleId, run);
    try {
      await run;
    } finally {
      if (this.queues.get(vehicleId) === run) this.queues.delete(vehicleId);
    }
  }

  private async runRules(vehicleId: string, records: NormalizedPosition[]): Promise<void> {
    const valid = records.filter((r) => r.gpsValid).sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    if (valid.length === 0) return;
    const config = await this.config(vehicleId);
    if (!config) return;
    let tripState = await this.trips.load(vehicleId);
    // Read from the database, not from this process: a restart or a second ingest instance must
    // still know that this vehicle's overspeed episode has already been alerted.
    let over = await this.loadOverspeed(vehicleId);
    // The rules an operator wrote for this vehicle, from the cache. `coverage` is what the two fixed
    // checks below stand down on: where a rule watches the same thing, the rule is the one that fires,
    // so one position never produces two alerts about the same event - one ruleless, one with a rule.
    const { rules } = await this.ruleEngine.coverage(vehicleId);
    if (rules.some((rule) => rule.type === 'overspeed') && !this.standingDown.has(vehicleId)) {
      this.standingDown.add(vehicleId);
      this.log.log(`Overspeed rules watch ${vehicleId}: while one is armed, the vehicle's own speed limit is not a second overspeed rule`);
    }
    const live: Sample[] = [];
    const lastPoint = tripState.prev;
    // The vehicle's own accuracy settings, not the global defaults: a truck that counts as moving
    // above 20 km/h must not open a trip at 6.
    const vehicleRules: Rules = {
      ...defaultRules,
      movingSpeedKmh: config.minMoveSpeedKmh,
      movingByIgnition: config.detectMoveBy === 'ignition',
      validByAvgSpeed: config.validByAvgSpeed,
    };

    for (const r of valid) {
      const ts = r.timestamp.getTime();
      // A record whose time the trip tracker would skip is not a new reading, and it must not weigh on
      // the average either. `advanceTrip` returns early for a repeated instant (trip-tracker.ts:32),
      // but the average window is updated before that call - so a device that re-uploads its buffer
      // used to change the average that decides whether the *next* record counts as movement. Measured
      // on the real processor: five readings at 12 km/h, a stop, then 6, with the stop repeated once,
      // opened no trip at all (the last average was 2 instead of 6). The duplicate is dropped here
      // before it can be counted, and the trip tracker keeps its own guard for any other caller.
      if (tripState.prev && ts <= tripState.prev.ts) continue;
      const point: Point = { ts, lat: r.latitude, lon: r.longitude, speedKmh: r.speedKmh,
        ignition: typeof r.attributes.ignition === 'boolean' ? r.attributes.ignition : null,
        avgSpeedKmh: this.averageSpeed(vehicleId, r.speedKmh) };

      const step = advanceTrip(tripState, point, vehicleRules);
      tripState = step.state;
      for (const e of step.events) await this.trips.record(vehicleId, e);

      // Live rules only make sense for fresh data; a buffered batch from hours ago must not raise alerts now.
      const isLive = Date.now() - ts < 10 * 60_000 && (!lastPoint || ts > lastPoint.ts);
      if (!isLive) continue;

      // Coverage is asked at this position's instant: a rule outside its weekly grid does not fire,
      // so it must not silence the fixed checks either - the vehicle's own limit and the zone's own
      // switches are the backstop at nights and weekends.
      const coverage = fixedCheckCoverage(rules, ts, ingestConfig.alertScheduleUtcOffsetMinutes);
      // No limit means no overspeed rule at all: the comparison below reads null as "every speed is
      // over the limit", so the episode is cleared instead of raising an alert for a limit nobody set.
      if (config.speedLimitKmh === null || coverage.overspeed) {
        over = emptyOverspeedState();
      } else {
        const o = checkOverspeed(over, ts, r.speedKmh, config.speedLimitKmh);
        over = o.state;
        if (o.alert) {
          // The text and the speed are written now, not left for a screen to infer: the events table
          // reads `message` as it stands, and an alert with no message reads as a row with nothing to say.
          await this.alerts.publish({ type: 'overspeed', vehicleId, occurredAt: r.timestamp, lat: r.latitude, lon: r.longitude,
            data: { speedKmh: r.speedKmh, limitKmh: config.speedLimitKmh },
            message: alertMessage('overspeed', { speedKmh: r.speedKmh, limitKmh: config.speedLimitKmh }),
            speedKmh: r.speedKmh });
        }
      }
      for (const f of config.fences) {
        const g = detectGeofence(f, f.inside, r.latitude, r.longitude);
        if (g.inside !== f.inside) {
          f.inside = g.inside;
          // A zone linked to this vehicle keeps its state in the link row; a zone that watches every
          // vehicle keeps it in the config cache, since there is no row of its own to write.
          if (f.linked) {
            await this.prisma.geofenceVehicle.update({ where: { geofenceId_vehicleId: { geofenceId: f.id, vehicleId } }, data: { inside: g.inside } });
          }
        }
        if (g.alert) {
          // A zone an enabled geofence rule watches is that rule's to report; the zone's own switches
          // would say the same thing a second time, without a rule behind it.
          const rule = coverage.zones.get(f.id);
          const covered = rule !== undefined && (g.alert === 'geofence_enter' ? rule.enter : rule.exit);
          if (!covered) {
            await this.alerts.publish({ type: g.alert, vehicleId, geofenceId: f.id, occurredAt: r.timestamp, lat: r.latitude, lon: r.longitude,
              message: alertMessage(g.alert, { zone: f.name ?? undefined }), speedKmh: r.speedKmh });
          }
        }
      }
      // The operator's own rules, evaluated after the fixed checks so a batch raises its alerts in one
      // place. Only live positions reach them, for the same reason: a buffered batch from hours ago
      // must not raise alerts now.
      const ignition = typeof r.attributes.ignition === 'boolean' ? r.attributes.ignition : null;
      live.push({
        ts, lat: r.latitude, lon: r.longitude, speedKmh: r.speedKmh, ignition,
        moving: vehicleRules.movingByIgnition && ignition !== null ? ignition : r.speedKmh > vehicleRules.movingSpeedKmh,
      });
    }
    await this.ruleEngine.evaluate(vehicleId, live);
    await this.saveOverspeed(vehicleId, over);
    await this.trips.save(vehicleId, tripState);
  }

  /** The episode in progress for this vehicle, or a fresh one when it has none. */
  private async loadOverspeed(vehicleId: string): Promise<OverspeedState> {
    const row = await this.prisma.overspeedState.findUnique({
      where: { vehicleId },
      select: { overSince: true, alerted: true },
    });
    return row ? { overSince: row.overSince ? row.overSince.getTime() : null, alerted: row.alerted } : emptyOverspeedState();
  }

  /** Writes the episode back so the next batch (or the next instance) continues from it. */
  private async saveOverspeed(vehicleId: string, state: OverspeedState): Promise<void> {
    const overSince = state.overSince === null ? null : new Date(state.overSince);
    await this.prisma.overspeedState.upsert({
      where: { vehicleId },
      create: { vehicleId, overSince, alerted: state.alerted },
      update: { overSince, alerted: state.alerted },
    });
  }

  /** Adds one reading and returns the average of the window, including it. */
  private averageSpeed(vehicleId: string, speedKmh: number): number {
    const window = this.recentSpeeds.get(vehicleId) ?? [];
    window.push(speedKmh);
    while (window.length > AVG_WINDOW) window.shift();
    this.recentSpeeds.set(vehicleId, window);
    return window.reduce((sum, s) => sum + s, 0) / window.length;
  }

  private async config(vehicleId: string): Promise<VehicleConfig | null> {
    const cached = this.configs.get(vehicleId);
    if (cached && Date.now() - cached.loadedAt < CACHE_MS) return cached;
    const [v, globalZones] = await Promise.all([
      this.prisma.vehicle.findUnique({
        where: { id: vehicleId },
        select: {
          speedLimitKmh: true, minMoveSpeedKmh: true, detectMoveBy: true, gpsCheck: true,
          geofences: { include: { geofence: true } },
        },
      }),
      // Zones with no vehicles on them watch every vehicle, the way the platform treats them.
      this.prisma.geofence.findMany({ where: { vehicles: { none: {} } } }),
    ]);
    if (!v) return null;
    const previous = new Map((cached?.fences ?? []).map((f) => [f.id, f.inside]));
    const linked = v.geofences.map((g) => ({ fence: g.geofence, inside: g.inside, linked: true }));
    const global = globalZones.map((f) => ({ fence: f, inside: null as boolean | null, linked: false }));
    const config: VehicleConfig = {
      speedLimitKmh: v.speedLimitKmh,
      minMoveSpeedKmh: v.minMoveSpeedKmh,
      detectMoveBy: v.detectMoveBy,
      validByAvgSpeed: v.gpsCheck,
      loadedAt: Date.now(),
      fences: [...linked, ...global]
        .map(({ fence, inside, linked: isLinked }) => toFence(fence, previous.get(fence.id) ?? inside, isLinked))
        .filter((f): f is Fence & { inside: boolean | null; linked: boolean } => f !== null),
    };
    this.configs.set(vehicleId, config);
    return config;
  }
}

/** A stored zone with the state this vehicle already had for it, or null when the row carries no shape. */
function toFence(row: FenceRow, inside: boolean | null, linked: boolean): (Fence & { inside: boolean | null; linked: boolean }) | null {
  const fence = fenceFromRow(row);
  return fence ? { ...fence, inside, linked } : null;
}
