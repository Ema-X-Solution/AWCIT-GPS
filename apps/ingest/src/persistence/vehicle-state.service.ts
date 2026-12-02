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
    if (updated.count > 0) this.geocoder.maybeUpdate(vehicleId, latest.latitude, latest.longitude);
    return latest;
  }
}
