'use client';
import { useEffect, useMemo, useState } from 'react';
import { zoneDayKey } from '@/lib/time-zone';
import { api } from './api';
import { dayRange } from './trip-format';
import { TrackPoint, Vehicle } from './types';
import { TimedPoint, tailByDistance, tailBySeconds } from './trail';

export type TrailPoint = [number, number];

/**
 * The tail drawn behind one vehicle: today's route cut to the last minute of movement (see
 * tailBySeconds), then to the length the vehicle's trail tab asks for, extended as live updates
 * arrive.
 */
export function useTrail(vehicle: Vehicle | null): TrailPoint[] {
  const [trail, setTrail] = useState<TimedPoint[]>([]);
  const id = vehicle?.id ?? null;

  useEffect(() => {
    setTrail([]);
    if (!id) return;
    let cancelled = false;
    const { from } = dayRange(zoneDayKey(new Date()));
    api<TrackPoint[]>(`/vehicles/${id}/positions?from=${from}&to=${new Date().toISOString()}`)
      .then((pts) => { if (!cancelled) setTrail((prev) => [...pts.map((p): TimedPoint => ({ lat: p.lat, lon: p.lon, t: Date.parse(p.ts) })), ...prev]); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [id]);

  const lat = vehicle?.lat ?? null;
  const lon = vehicle?.lon ?? null;
  useEffect(() => {
    if (lat === null || lon === null) return;
    setTrail((prev) => {
      const last = prev[prev.length - 1];
      return last && last.lat === lat && last.lon === lon ? prev : [...prev, { lat, lon, t: Date.now() }];
    });
  }, [lat, lon]);

  const km = vehicle?.trailDistanceKm;
  // The window decides what the tail is; the dialog's number only caps how far back it may reach, so
  // a vehicle set to 0 still draws nothing.
  return useMemo(() => tailByDistance(tailBySeconds(trail), km), [trail, km]);
}
