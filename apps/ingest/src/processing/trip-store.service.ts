import { Injectable } from '@nestjs/common';
import { PrismaService } from '../persistence/prisma.service';
import { emptyTripState, OpenTrip, TripEvent, TripState } from './trip-tracker';

/** Keeps trip state in memory and mirrors the open trip into the trips table. */
@Injectable()
export class TripStore {
  private readonly states = new Map<string, TripState>();
  private readonly tripIds = new Map<string, string>();

  constructor(private readonly prisma: PrismaService) {}

  /** In-memory state, or rebuilt from the open trip row after a restart. */
  async load(vehicleId: string): Promise<TripState> {
    const known = this.states.get(vehicleId);
    if (known) return known;
    const open = await this.prisma.trip.findFirst({ where: { vehicleId, endedAt: null }, orderBy: { startedAt: 'desc' } });
    const state = emptyTripState();
    if (open && open.lastMovingAt) {
      this.tripIds.set(vehicleId, open.id);
      state.trip = {
        startedAt: open.startedAt.getTime(), startLat: open.startLat, startLon: open.startLon,
        distanceM: open.distanceM, maxSpeedKmh: open.maxSpeedKmh, lastMovingAt: open.lastMovingAt.getTime(),
        endLat: open.endLat ?? open.startLat, endLon: open.endLon ?? open.startLon,
      };
      state.prev = { ts: open.lastMovingAt.getTime(), lat: state.trip.endLat, lon: state.trip.endLon, speedKmh: 0, ignition: null };
    }
    this.states.set(vehicleId, state);
    return state;
  }

  async record(vehicleId: string, e: TripEvent): Promise<void> {
    if (e.kind === 'started') {
      // Keyed by the position it started at: a second run over the same start - after a crash between
      // the write and the job's marker - finds the trip instead of creating a twin.
      const row = this.row(vehicleId, e.trip);
      const created = await this.prisma.trip.upsert({
        where: { vehicleId_startedAt: { vehicleId, startedAt: row.startedAt } },
        create: row,
        update: {},
      });
      this.tripIds.set(vehicleId, created.id);
      return;
    }
    const id = this.tripIds.get(vehicleId);
    if (id) await this.prisma.trip.update({ where: { id }, data: { ...this.row(vehicleId, e.trip), endedAt: new Date(e.trip.lastMovingAt) } });
    this.tripIds.delete(vehicleId);
  }

  /** Writes the latest numbers of the open trip (distance, max speed, last position). */
  async save(vehicleId: string, state: TripState): Promise<void> {
    this.states.set(vehicleId, state);
    const id = this.tripIds.get(vehicleId);
    if (state.trip && id) await this.prisma.trip.update({ where: { id }, data: this.row(vehicleId, state.trip) });
  }

  private row(vehicleId: string, t: OpenTrip) {
    return {
      vehicleId, startedAt: new Date(t.startedAt), startLat: t.startLat, startLon: t.startLon,
      endLat: t.endLat, endLon: t.endLon, distanceM: t.distanceM, maxSpeedKmh: t.maxSpeedKmh, lastMovingAt: new Date(t.lastMovingAt),
    };
  }
}
