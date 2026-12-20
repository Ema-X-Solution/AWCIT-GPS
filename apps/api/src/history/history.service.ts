import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { Actor, assertVehicleAccess } from '../common/vehicle-scope';
import { HistoryPoint, segmentHistory } from './segments';

/** How many readings one request may read. A device on a one-second interval is stopped here. */
export const MAX_POINTS = 50_000;
/** The longest range one request may ask for, so a year of a fleet is never one query. */
export const MAX_RANGE_DAYS = 31;

export interface HistoryQuery {
  from: Date;
  to: Date;
  /** A standstill at least this long is a parking record; anything shorter stays inside the drive. */
  stopSec: number;
  /** Read the rows the device sent with an invalid fix too, instead of the valid ones only. */
  includeInvalid: boolean;
}

/**
 * One vehicle's day, as records.
 *
 * The records are computed from the stored positions on read: a day is a few thousand rows through
 * the (vehicle_id, ts) index, which is cheaper than keeping a second copy of the day in a table that
 * would then have to be rebuilt every time the threshold or the movement rule changed. Nothing here
 * writes.
 */
@Injectable()
export class HistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async history(actor: Actor | undefined, vehicleId: string, query: HistoryQuery) {
    await assertVehicleAccess(this.prisma, actor, vehicleId);
    const vehicle = await this.prisma.vehicle.findUnique({
      where: { id: vehicleId },
      select: { id: true, name: true, minMoveSpeedKmh: true, detectMoveBy: true },
    });
    if (!vehicle) throw new NotFoundException();

    const rows = await this.prisma.position.findMany({
      where: {
        vehicleId,
        ts: { gte: query.from, lte: query.to },
        ...(query.includeInvalid ? {} : { gpsValid: true }),
      },
      orderBy: { ts: 'asc' },
      take: MAX_POINTS + 1,
      select: { ts: true, lat: true, lon: true, speedKmh: true, altitude: true, gpsValid: true, attributes: true },
    });
    if (rows.length > MAX_POINTS) {
      throw new BadRequestException(`the range holds more than ${MAX_POINTS} readings; narrow it or raise the stop threshold's range`);
    }

    // The vehicle's own rule decides what "moving" means: its ignition bit when it was set up that
    // way and the device reports one, otherwise its own minimum move speed. A reading that carries no
    // ignition bit falls back to speed, so one protocol's silence never freezes the whole day.
    const byIgnition = vehicle.detectMoveBy === 'ignition';
    const points: HistoryPoint[] = rows.map((row) => {
      const attributes = (row.attributes ?? {}) as Record<string, unknown>;
      const ignition = typeof attributes.ignition === 'boolean' ? attributes.ignition : null;
      const moving = byIgnition && ignition !== null ? ignition : row.speedKmh > vehicle.minMoveSpeedKmh;
      return { ts: row.ts.getTime(), lat: row.lat, lon: row.lon, speedKmh: row.speedKmh, moving };
    });

    const { segments, totals } = segmentHistory(points, query.stopSec);
    return {
      vehicleId: vehicle.id,
      vehicleName: vehicle.name,
      from: query.from.toISOString(),
      to: query.to.toISOString(),
      stopSec: query.stopSec,
      includeInvalid: query.includeInvalid,
      segments,
      // The route is the same points the records were cut from, at full resolution: the screen draws
      // a line through them and the data table pages through them.
      // The odometer the device itself reports (Teltonika IO 16), when the reading carries one. The
      // screen's COUNT tab plots it; a reading without it leaves the tab with nothing to draw.
      route: rows.map((row) => {
        const attrs = (row.attributes ?? {}) as Record<string, unknown>;
        const odo = attrs.totalOdometerM;
        return {
          ts: row.ts.getTime(), lat: row.lat, lon: row.lon, speedKmh: row.speedKmh, altitude: row.altitude,
          valid: row.gpsValid, odometerM: typeof odo === 'number' ? odo : null,
        };
      }),
      totals,
    };
  }
}
