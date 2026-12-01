import { distanceMeters } from '@awcit/core';

export interface CircleFence { id: string; centerLat: number; centerLon: number; radiusM: number; alertOnEnter: boolean; alertOnExit: boolean }

export const isInside = (f: CircleFence, lat: number, lon: number): boolean =>
  distanceMeters(f.centerLat, f.centerLon, lat, lon) <= f.radiusM;

/**
 * Compares the previous state with the current position.
 * The first ever reading only records the state: no alert for a vehicle that simply starts inside.
 */
export function detectGeofence(f: CircleFence, wasInside: boolean | null, lat: number, lon: number) {
  const inside = isInside(f, lat, lon);
  let alert: 'geofence_enter' | 'geofence_exit' | null = null;
  if (wasInside !== null && wasInside !== inside) {
    if (inside && f.alertOnEnter) alert = 'geofence_enter';
    if (!inside && f.alertOnExit) alert = 'geofence_exit';
  }
  return { inside, alert };
}
