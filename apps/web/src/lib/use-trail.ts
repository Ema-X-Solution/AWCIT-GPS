'use client';
import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { dayRange } from './trip-format';
import { TrackPoint, Vehicle } from './types';
import { tailPoints } from './trail';

export type TrailPoint = [number, number];

/**
 * The tail drawn behind one vehicle: today's route, cut to the length the vehicle's trail tab asks
 * for (0-10 points, the last ones), then extended as live updates arrive.
 */
export function useTrail(vehicle: Vehicle | null): TrailPoint[] {
  const [trail, setTrail] = useState<TrailPoint[]>([]);
  const id = vehicle?.id ?? null;

  useEffect(() => {
    setTrail([]);
    if (!id) return;
    let cancelled = false;
    const { from } = dayRange(new Date().toLocaleDateString('sv-SE'));
    api<TrackPoint[]>(`/vehicles/${id}/positions?from=${from}&to=${new Date().toISOString()}`)
      .then((pts) => { if (!cancelled) setTrail((prev) => [...pts.map((p): TrailPoint => [p.lat, p.lon]), ...prev]); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [id]);

  const lat = vehicle?.lat ?? null;
  const lon = vehicle?.lon ?? null;
  useEffect(() => {
    if (lat === null || lon === null) return;
    setTrail((prev) => {
      const last = prev[prev.length - 1];
      return last && last[0] === lat && last[1] === lon ? prev : [...prev, [lat, lon]];
    });
  }, [lat, lon]);

  const length = vehicle?.trailLength;
  // The dialog's number is the number of points drawn, so a shorter tail is a slice, not a shorter load.
  return useMemo(() => tailPoints(trail, length), [trail, length]);
}
