import { distanceMeters } from '@awcit/core';

export interface FencePoint { lat: number; lon: number }

interface FenceBase { id: string; /** The zone's name, for the alert it raises. */ name?: string | null; alertOnEnter: boolean; alertOnExit: boolean }

export interface CircleFence extends FenceBase { shape?: 'circle'; centerLat: number; centerLon: number; radiusM: number }
export interface PolygonFence extends FenceBase { shape: 'polygon'; polygon: FencePoint[] }

export type Fence = CircleFence | PolygonFence;

export const isInsideCircle = (f: CircleFence, lat: number, lon: number): boolean =>
  distanceMeters(f.centerLat, f.centerLon, lat, lon) <= f.radiusM;

/**
 * Ray casting: a point is inside when a line cast east crosses an odd number of edges.
 * Zones are small enough that a flat projection is accurate for this test.
 */
export function isInsidePolygon(points: FencePoint[], lat: number, lon: number): boolean {
  if (points.length < 3) return false;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i];
    const b = points[j];
    const crosses = (a.lat > lat) !== (b.lat > lat)
      && lon < ((b.lon - a.lon) * (lat - a.lat)) / (b.lat - a.lat) + a.lon;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Either shape answers the same question, so the processor never branches on the type. */
export function isInside(f: Fence, lat: number, lon: number): boolean {
  return f.shape === 'polygon' ? isInsidePolygon(f.polygon, lat, lon) : isInsideCircle(f, lat, lon);
}

/**
 * Compares the previous state with the current position.
 * The first ever reading only records the state: no alert for a vehicle that simply starts inside.
 */
export function detectGeofence(f: Fence, wasInside: boolean | null, lat: number, lon: number) {
  const inside = isInside(f, lat, lon);
  let alert: 'geofence_enter' | 'geofence_exit' | null = null;
  if (wasInside !== null && wasInside !== inside) {
    if (inside && f.alertOnEnter) alert = 'geofence_enter';
    if (!inside && f.alertOnExit) alert = 'geofence_exit';
  }
  return { inside, alert };
}

/** Reads a stored polygon, ignoring anything that is not a list of corners. */
export function readPolygon(value: unknown): FencePoint[] | null {
  if (!Array.isArray(value)) return null;
  const points = value.filter((p): p is FencePoint =>
    typeof p === 'object' && p !== null && Number.isFinite((p as FencePoint).lat) && Number.isFinite((p as FencePoint).lon));
  return points.length >= 3 ? points : null;
}

/** A zone as the database keeps it. */
export interface FenceRow {
  id: string; name?: string | null; shape: string; polygon: unknown;
  centerLat: number | null; centerLon: number | null; radiusM: number | null;
  alertOnEnter: boolean; alertOnExit: boolean;
}

/**
 * A stored zone as the detector wants it, or null when the row carries nothing the detector can use.
 * A row marked polygon that kept no corners is still a zone when it has a centre and a radius: rows
 * written before polygons existed, and clients that leave the shape out, land there, and reading
 * them as the circle they were drawn as keeps their enter and exit alerts working.
 */
export function fenceFromRow(row: FenceRow): Fence | null {
  if (row.shape === 'polygon') {
    const polygon = readPolygon(row.polygon);
    if (polygon) {
      return { id: row.id, name: row.name ?? null, shape: 'polygon', polygon, alertOnEnter: row.alertOnEnter, alertOnExit: row.alertOnExit };
    }
  }
  if (row.centerLat === null || row.centerLon === null || row.radiusM === null) return null;
  return {
    id: row.id, name: row.name ?? null, shape: 'circle', centerLat: row.centerLat, centerLon: row.centerLon, radiusM: row.radiusM,
    alertOnEnter: row.alertOnEnter, alertOnExit: row.alertOnExit,
  };
}
