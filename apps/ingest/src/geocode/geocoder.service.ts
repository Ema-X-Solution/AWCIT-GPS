import { Injectable, Logger } from '@nestjs/common';
import { geocodeConfig } from '../config/geocode.config';
import { PrismaService } from '../persistence/prisma.service';

/** Round to ~111 m so repeat pings and nearby vehicles share one cache entry. */
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const keyOf = (lat: number, lon: number): string => `${round3(lat)},${round3(lon)}`;

const distanceM = (aLat: number, aLon: number, bLat: number, bLon: number): number => {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLon = (bLon - aLon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
};

/**
 * Fills Vehicle.lastAddress from the latest position, cache first.
 * Never blocks the packet path: callers fire and forget, failures are logged
 * and dropped. External calls are serialized and rate limited (Nominatim
 * allows at most one request per second).
 */
@Injectable()
export class Geocoder {
  private readonly log = new Logger(Geocoder.name);
  private readonly lastGeocoded = new Map<string, { lat: number; lon: number }>();
  private lastRequestAt = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly prisma: PrismaService) {}

  /** Wait for every queued lookup (tests and graceful shutdown). */
  async drain(): Promise<void> {
    await this.queue;
  }

  /** Fire-and-forget: resolve the address when the vehicle moved enough since the last lookup. */
  maybeUpdate(vehicleId: string, lat: number, lon: number): void {
    if (!geocodeConfig.enabled) return;
    const prev = this.lastGeocoded.get(vehicleId);
    if (prev && distanceM(prev.lat, prev.lon, lat, lon) < geocodeConfig.minMoveM) return;
    this.lastGeocoded.set(vehicleId, { lat, lon });
    this.queue = this.queue.then(() => this.resolve(vehicleId, lat, lon).catch((e) => this.log.warn(`geocode failed: ${e}`)));
  }

  private async resolve(vehicleId: string, lat: number, lon: number): Promise<void> {
    const key = keyOf(lat, lon);
    const cached = await this.prisma.geocodeCache.findUnique({ where: { key } });
    let display = cached?.displayName;
    if (!display) {
      display = (await this.fetch(lat, lon)) ?? undefined;
      if (!display) return;
      await this.prisma.geocodeCache.upsert({ where: { key }, create: { key, lat, lon, displayName: display }, update: {} });
    }
    await this.prisma.vehicle.update({ where: { id: vehicleId }, data: { lastAddress: display, lastAddressAt: new Date() } });
  }

  /** One serialized request per minIntervalMs; returns the display name or null on any failure. */
  private async fetch(lat: number, lon: number): Promise<string | null> {
    const wait = this.lastRequestAt + geocodeConfig.minIntervalMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastRequestAt = Date.now();
    const url = `${geocodeConfig.url}?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&accept-language=${encodeURIComponent(geocodeConfig.language)}`;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': geocodeConfig.userAgent },
        signal: AbortSignal.timeout(geocodeConfig.timeoutMs),
      });
      if (!res.ok) {
        this.log.warn(`geocoder HTTP ${res.status}`);
        return null;
      }
      const body = (await res.json()) as { display_name?: string };
      return typeof body.display_name === 'string' && body.display_name.length > 0 ? body.display_name : null;
    } catch (e) {
      this.log.warn(`geocoder request failed: ${e}`);
      return null;
    }
  }
}
