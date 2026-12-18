import { Injectable } from '@nestjs/common';
import { NormalizedPosition } from '@awcit/core';
import { Prisma } from '@awcit/db';
import { Geocoder } from '../geocode/geocoder.service';
import { PrismaService } from './prisma.service';

@Injectable()
export class VehicleState {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geocoder: Geocoder,
  ) {}

  /**
   * Updates the vehicle's latest state from the newest valid record.
   * Records without a GPS fix never move the marker. Older records never overwrite newer state.
   *
   * Answers with the record it moved the marker to, and with nothing when the conditional update
   * matched no row - which is exactly the case where the vehicle already holds a newer position. All
   * three callers gate the announce on this answer (`forward-ingest.service.ts:357`,
   * `frame-handler.service.ts:107`, `outbox-worker.service.ts:114`), so answering with the record in
   * that case announced a position that was no longer the vehicle's current one.
   */
  async update(vehicleId: string | null, records: NormalizedPosition[]): Promise<NormalizedPosition | null> {
    if (!vehicleId) return null;
    const valid = records.filter((r) => r.gpsValid);
    if (valid.length === 0) return null;
    const latest = valid.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
    const ignition = typeof latest.attributes.ignition === 'boolean' ? latest.attributes.ignition : null;
    const updated = await this.prisma.vehicle.updateMany({
      where: { id: vehicleId, OR: [{ lastPositionAt: null }, { lastPositionAt: { lt: latest.timestamp } }] },
      data: {
        lastLat: latest.latitude,
        lastLon: latest.longitude,
        lastSpeedKmh: latest.speedKmh,
        lastHeading: latest.heading,
        lastPositionAt: latest.timestamp,
        ...(ignition !== null ? { ignition } : {}),
        lastAttributes: latest.attributes as Prisma.InputJsonObject,
      },
    });
    if (updated.count === 0) return null;
    this.geocoder.maybeUpdate(vehicleId, latest.latitude, latest.longitude);
    return latest;
  }
}
