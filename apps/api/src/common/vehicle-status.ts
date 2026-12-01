export type VehicleStatus = 'moving' | 'stopped' | 'offline';

/** Derives the list status from the last update time and speed. */
export function vehicleStatus(
  lastPositionAt: Date | null,
  lastSpeedKmh: number | null,
  offlineAfterSeconds: number,
  now: Date = new Date(),
): VehicleStatus {
  if (!lastPositionAt) return 'offline';
  if (now.getTime() - lastPositionAt.getTime() > offlineAfterSeconds * 1000) return 'offline';
  return (lastSpeedKmh ?? 0) > 3 ? 'moving' : 'stopped';
}
