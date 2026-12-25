'use client';
import { useCallback } from 'react';
import { api } from './api';
import { useResource } from './live-store';
import { Geofence } from './types';

/** The one key the zone list lives under. */
export const GEOFENCES_KEY = 'geofences';

const fetchGeofences = () => api<Geofence[]>('/geofences');

/**
 * The zones, read once for the whole page. The map draws them, the alerts screen filters by them and
 * the sharing screen lists them; they used to be three separate reads of the same list.
 */
export function useGeofences() {
  const { data, loading, failed, reload } = useResource<Geofence[]>(GEOFENCES_KEY, fetchGeofences);
  const refresh = useCallback(async () => { await reload(); }, [reload]);
  return { fences: data ?? [], loading, failed, reload: refresh };
}
