'use client';
import { useCallback } from 'react';
import { api } from './api';
import { onRealtime } from './realtime';
import { ensureResource, getResource, patchResource, reloadResource, useResource } from './live-store';
import { Vehicle } from './types';

/** The one key the fleet list lives under. */
export const VEHICLES_KEY = 'vehicles';

const fetchVehicles = () => api<Vehicle[]>('/vehicles');

let feedStarted = false;

/**
 * Folds pushed vehicle updates into the shared list, once for the whole tab.
 *
 * It used to be one subscription per component that called `useVehicles`, which meant the map, the
 * panel and the table each patched their own copy. One subscription keeps one copy current, and a
 * reconnect refetches it: the pushes only carry deltas, so whatever arrived while the socket was down
 * was never delivered.
 */
function ensureVehicleFeed(): void {
  if (feedStarted || typeof window === 'undefined') return;
  feedStarted = true;
  onRealtime(
    (message) => {
      if (message.type !== 'vehicle') return;
      patchResource<Vehicle[]>(VEHICLES_KEY, (prev) => {
        const at = prev.findIndex((v) => v.id === message.vehicle.id);
        if (at === -1) return [...prev, message.vehicle];
        const next = [...prev];
        next[at] = message.vehicle;
        return next;
      });
    },
    () => { void reloadResource<Vehicle[]>(VEHICLES_KEY); },
  );
}

/**
 * Vehicle list that loads once per page and then follows live updates. The one-minute re-read keeps
 * «offline» honest: a car goes offline with time, not with a message.
 */
export function useVehicles() {
  ensureVehicleFeed();
  const { data, loading, reload } = useResource<Vehicle[]>(VEHICLES_KEY, fetchVehicles, { refreshMs: 60_000 });
  const refresh = useCallback(async () => { await reload(); }, [reload]);
  return { vehicles: data ?? [], loading, reload: refresh };
}

/**
 * The fleet list for the callers that are not components: a screen that reads it once beside other
 * lists gets the page's copy instead of a second request for the same rows.
 */
export async function vehiclesOnce(): Promise<Vehicle[]> {
  ensureResource<Vehicle[]>(VEHICLES_KEY, fetchVehicles);
  const kept = getResource<Vehicle[]>(VEHICLES_KEY);
  if (kept) return kept;
  return (await reloadResource<Vehicle[]>(VEHICLES_KEY)) ?? [];
}
