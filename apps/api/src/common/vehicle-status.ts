import { platformDay } from '@awcit/core';
export type VehicleStatus = 'moving' | 'idle' | 'stopped' | 'offline' | 'disabled' | 'expired';

/** Above this speed a vehicle counts as moving; at or below it the ignition decides idle vs stopped. */
export const MOVING_SPEED_KMH = 3;

/**
 * Rank of each status, in the order they take precedence when a vehicle qualifies for
 * more than one: a switched-off device first, then an expired SIM, then no contact.
 * Also the sort order of the status column.
 */
export const STATUS_RANK: Record<VehicleStatus, number> = {
  disabled: 1, expired: 2, offline: 3, moving: 4, idle: 5, stopped: 6,
};

export interface VehicleStatusInput {
  lastPositionAt: Date | null;
  lastSpeedKmh: number | null;
  ignition: boolean | null;
  /**
   * false when the vehicle has devices and none of them is switched on,
   * true when at least one is, null when it has no device at all.
   */
  deviceEnabled?: boolean | null;
  /** Date the SIM runs out; a date before today makes the vehicle expired. */
  simExpiresAt?: Date | null;
}

/**
 * The day "now" falls on in the platform's zone, as a date at UTC midnight: what a `date` column is
 * compared against. It used to be UTC's day, which is three hours behind Riyadh's, so an expiry dated
 * today read as tomorrow between midnight and 03:00.
 */
export function startOfDay(now: Date): Date {
  return platformDay(now);
}

/** A SIM that runs out today or earlier counts as expired. */
export function simExpired(simExpiresAt: Date | null | undefined, now: Date): boolean {
  return !!simExpiresAt && simExpiresAt.getTime() <= startOfDay(now).getTime();
}

/**
 * Derives the list status, in the same precedence the SQL in vehicles.sql.ts uses:
 * a device that is switched off is disabled, an expired SIM is expired, and only then
 * does the position decide offline / moving / idle / stopped.
 */
export function vehicleStatus(input: VehicleStatusInput, offlineAfterSeconds: number, now: Date = new Date()): VehicleStatus {
  if (input.deviceEnabled === false) return 'disabled';
  if (simExpired(input.simExpiresAt, now)) return 'expired';
  if (!input.lastPositionAt) return 'offline';
  if (now.getTime() - input.lastPositionAt.getTime() > offlineAfterSeconds * 1000) return 'offline';
  if ((input.lastSpeedKmh ?? 0) > MOVING_SPEED_KMH) return 'moving';
  return input.ignition === true ? 'idle' : 'stopped';
}
