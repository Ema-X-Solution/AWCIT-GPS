'use client';
import { useEffect, useState } from 'react';
import { api } from './api';
import { dayRange } from './trip-format';
import { TrackPoint, Vehicle } from './types';

export type TrailPoint = [number, number];

/** Today's route for one vehicle: loaded once, then extended as live updates arrive. */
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

  return trail;
}
