import type { Vehicle } from './types';

export type VehicleStatus = 'moving' | 'idle' | 'stopped' | 'offline' | 'disabled' | 'expired';

/** Above this speed a vehicle counts as moving; at or below it the ignition decides idle vs stopped. */
export const MOVING_SPEED_KMH = 3;

/**
 * How long without a position before a vehicle reads as offline. It mirrors the api's
 * `OFFLINE_AFTER_SECONDS` (apps/api/src/config/api.config.ts, default 1800); the deployment can set
 * both with the same value.
 */
export const OFFLINE_AFTER_SECONDS = Number(process.env.NEXT_PUBLIC_OFFLINE_AFTER_SECONDS ?? 1800);

/**
 * The vehicle's status at a given moment, worked out in the browser.
 *
 * The api answers with the status as of the request, and a car goes offline by the clock rather than
 * by a message: nothing is pushed when a device simply stops reporting. Rather than ask the api again
 * every minute for the whole fleet, the screen re-derives the one field that changes with time from
 * the position it already holds. Same precedence as apps/api/src/common/vehicle-status.ts.
 */
export function statusAt(vehicle: Vehicle, nowMs: number): VehicleStatus {
  if (vehicle.deviceEnabled === false) return 'disabled';
  if (vehicle.isExpired) return 'expired';
  if (!vehicle.lastPositionAt) return 'offline';
  const seen = Date.parse(vehicle.lastPositionAt);
  if (!Number.isFinite(seen)) return vehicle.status;
  if (nowMs - seen > OFFLINE_AFTER_SECONDS * 1000) return 'offline';
  if ((vehicle.speedKmh ?? 0) > MOVING_SPEED_KMH) return 'moving';
  return vehicle.ignition === true ? 'idle' : 'stopped';
}

/** The fleet with each status read at `nowMs`. */
export function statusesAt(vehicles: Vehicle[], nowMs: number): Vehicle[] {
  return vehicles.map((vehicle) => ({ ...vehicle, status: statusAt(vehicle, nowMs) }));
}
