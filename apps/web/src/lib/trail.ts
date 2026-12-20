/** A reading on the trail with the moment it was recorded, in epoch milliseconds. */
export interface TimedPoint { lat: number; lon: number; t: number }

/** How long the tail behind a vehicle stays on the map. */
export const TRAIL_WINDOW_SECONDS = 60;

/**
 * The tail as a sliding window of time rather than a length of road: only the readings from the last
 * `seconds` stay, and the older stretch is erased as the vehicle moves. Devices report roughly every
 * 30 seconds, so a strict window would usually hold the newest reading alone; when the newest two
 * readings are further apart than the window, the newest pair is kept instead, which is the short
 * tail a tracker shows while the vehicle is moving.
 */
export function tailBySeconds(points: TimedPoint[], seconds = TRAIL_WINDOW_SECONDS, maxPoints = 400): [number, number][] {
  if (points.length < 2) return points.map((p): [number, number] => [p.lat, p.lon]);
  const newest = points[points.length - 1];
  const windowMs = Math.max(0, seconds) * 1000;
  let start = points.length - 1;
  while (start > 0 && newest.t - points[start - 1].t <= windowMs) start -= 1;
  // Nothing inside the window but the newest reading: the gap is wider than the window, so the last
  // two readings are the shortest tail that still shows where the vehicle just came from.
  if (start === points.length - 1) start = points.length - 2;
  const from = Math.max(start, points.length - maxPoints);
  return points.slice(from).map((p): [number, number] => [p.lat, p.lon]);
}

/**
 * The tail behind the arrow: the last `maxKm` kilometres of the line, walking back from the newest
 * point, and never more than `maxPoints` points so a long idle stretch cannot flood the polyline.
 * Distance, not a count, is what makes it a tail: five points is a stub, two kilometres is a trail.
 */
export function tailByDistance(points: [number, number][], maxKm: number | undefined, maxPoints = 400): [number, number][] {
  const km = maxKm ?? 2;
  if (!Number.isFinite(km) || km <= 0) return [];
  if (points.length < 2) return points.slice(-maxPoints);
  const out: [number, number][] = [points[points.length - 1]];
  let metres = 0;
  const budget = km * 1000;
  for (let i = points.length - 2; i >= 0 && out.length < maxPoints; i -= 1) {
    metres += haversineMetres(points[i], points[i + 1]);
    out.push(points[i]);
    if (metres >= budget) break;
  }
  return out.reverse();
}

/** Metres between two [lat, lon] points. */
function haversineMetres(a: [number, number], b: [number, number]): number {
  const R = 6371000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The last `length` points of a trail: the old count-based cut, kept for the trip preview. */
export function tailPoints(points: [number, number][], length: number | undefined): [number, number][] {
  const n = Math.trunc(length ?? 5);
  // 0 is a valid setting in the dialog and means no tail at all, so it is not the same as "unset".
  if (!Number.isFinite(n) || n <= 0) return [];
  return points.length > n ? points.slice(-n) : points;
}
