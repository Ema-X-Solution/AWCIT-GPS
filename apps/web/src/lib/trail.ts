/** The last `length` points of a trail: the tail the vehicle dialog's trail tab asks for. */
export function tailPoints(points: [number, number][], length: number | undefined): [number, number][] {
  const n = Math.trunc(length ?? 5);
  // 0 is a valid setting in the dialog and means no tail at all, so it is not the same as "unset".
  if (!Number.isFinite(n) || n <= 0) return [];
  return points.length > n ? points.slice(-n) : points;
}
