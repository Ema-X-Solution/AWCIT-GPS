import { Injectable, Logger } from '@nestjs/common';
import { NormalizedPosition } from '@awcit/core';
import { PrismaService } from '../persistence/prisma.service';
import { AlertPublisher } from './alert-publisher.service';
import { TripStore } from './trip-store.service';
import { CircleFence, detectGeofence } from './geofence-detector';
import { checkOverspeed, emptyOverspeedState, OverspeedState } from './overspeed-detector';
import { advanceTrip, Point } from './trip-tracker';

const CACHE_MS = 30_000;

interface VehicleConfig { speedLimitKmh: number; fences: Array<CircleFence & { inside: boolean | null }>; loadedAt: number }

/** Runs trips, overspeed and geofence rules on new records for one vehicle. */
@Injectable()
export class VehicleProcessor {
  private readonly log = new Logger(VehicleProcessor.name);
  private readonly overspeed = new Map<string, OverspeedState>();
  private readonly configs = new Map<string, VehicleConfig>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly trips: TripStore,
    private readonly alerts: AlertPublisher,
  ) {}

  /** Forget cached limits and geofences (used by tests; the cache also expires by itself). */
  clearCache(): void { this.configs.clear(); }

  async process(vehicleId: string, records: NormalizedPosition[]): Promise<void> {
    const valid = records.filter((r) => r.gpsValid).sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    if (valid.length === 0) return;
    const config = await this.config(vehicleId);
    if (!config) return;
    let tripState = await this.trips.load(vehicleId);
    let over = this.overspeed.get(vehicleId) ?? emptyOverspeedState();
    const lastPoint = tripState.prev;

    for (const r of valid) {
      const ts = r.timestamp.getTime();
      const point: Point = { ts, lat: r.latitude, lon: r.longitude, speedKmh: r.speedKmh,
        ignition: typeof r.attributes.ignition === 'boolean' ? r.attributes.ignition : null };

      const step = advanceTrip(tripState, point);
      tripState = step.state;
      for (const e of step.events) await this.trips.record(vehicleId, e);

      // Live rules only make sense for fresh data; a buffered batch from hours ago must not raise alerts now.
      const isLive = Date.now() - ts < 10 * 60_000 && (!lastPoint || ts > lastPoint.ts);
      if (!isLive) continue;

      const o = checkOverspeed(over, ts, r.speedKmh, config.speedLimitKmh);
      over = o.state;
      if (o.alert) {
        await this.alerts.publish({ type: 'overspeed', vehicleId, occurredAt: r.timestamp, lat: r.latitude, lon: r.longitude,
          data: { speedKmh: r.speedKmh, limitKmh: config.speedLimitKmh } });
      }
      for (const f of config.fences) {
        const g = detectGeofence(f, f.inside, r.latitude, r.longitude);
        if (g.inside !== f.inside) {
          f.inside = g.inside;
          await this.prisma.geofenceVehicle.update({ where: { geofenceId_vehicleId: { geofenceId: f.id, vehicleId } }, data: { inside: g.inside } });
        }
        if (g.alert) {
          await this.alerts.publish({ type: g.alert, vehicleId, geofenceId: f.id, occurredAt: r.timestamp, lat: r.latitude, lon: r.longitude });
        }
      }
    }
    this.overspeed.set(vehicleId, over);
    await this.trips.save(vehicleId, tripState);
  }

  private async config(vehicleId: string): Promise<VehicleConfig | null> {
    const cached = this.configs.get(vehicleId);
    if (cached && Date.now() - cached.loadedAt < CACHE_MS) return cached;
    const v = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: { speedLimitKmh: true, geofences: { include: { geofence: true } } },
    });
    if (!v) return null;
    const previous = new Map((cached?.fences ?? []).map((f) => [f.id, f.inside]));
    const config: VehicleConfig = {
      speedLimitKmh: v.speedLimitKmh,
      loadedAt: Date.now(),
      fences: v.geofences
        .filter((g) => g.geofence.centerLat !== null && g.geofence.centerLon !== null && g.geofence.radiusM !== null)
        .map((g) => ({
          id: g.geofenceId,
          centerLat: g.geofence.centerLat as number,
          centerLon: g.geofence.centerLon as number,
          radiusM: g.geofence.radiusM as number,
          alertOnEnter: g.geofence.alertOnEnter,
          alertOnExit: g.geofence.alertOnExit,
          inside: previous.get(g.geofenceId) ?? g.inside,
        })),
    };
    this.configs.set(vehicleId, config);
    return config;
  }
}
