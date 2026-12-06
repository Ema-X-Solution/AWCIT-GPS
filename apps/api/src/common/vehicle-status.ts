export type VehicleStatus = 'moving' | 'idle' | 'stopped' | 'offline';

/** Above this speed a vehicle counts as moving; at or below it the ignition decides idle vs stopped. */
export const MOVING_SPEED_KMH = 3;

/**
 * Derives the list status from the last update time, speed and ignition.
 * No position or one older than the offline window is offline. Otherwise a
 * vehicle above the speed threshold is moving; at or below it, ignition on is
 * idle (parked with the engine running) and ignition off or unknown is stopped.
 */
export function vehicleStatus(
  lastPositionAt: Date | null,
  lastSpeedKmh: number | null,
  ignition: boolean | null,
  offlineAfterSeconds: number,
  now: Date = new Date(),
): VehicleStatus {
  if (!lastPositionAt) return 'offline';
  if (now.getTime() - lastPositionAt.getTime() > offlineAfterSeconds * 1000) return 'offline';
  if ((lastSpeedKmh ?? 0) > MOVING_SPEED_KMH) return 'moving';
  return ignition === true ? 'idle' : 'stopped';
}
