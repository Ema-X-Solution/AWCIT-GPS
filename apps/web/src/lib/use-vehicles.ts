'use client';
import { useCallback, useMemo } from 'react';
import { api } from './api';
import { onRealtime } from './realtime';
import { ensureResource, getResource, patchResource, reloadResource, useResource } from './live-store';
import { statusesAt } from './vehicle-status';
import { useNow } from './use-now';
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
    // A reconnect a minute later has a minute of pushes to make up for; a connect that lands right
    // after the screen read the list has nothing to make up for, and reading it again would only
    // double the first load.
    () => { void reloadResource<Vehicle[]>(VEHICLES_KEY, { ifOlderThanMs: 10_000 }); },
  );
}

/**
 * Vehicle list that loads once per page and then follows live updates.
 *
 * There is no timer here. The list used to be re-read every minute so that a car which stopped
 * reporting would turn «offline»; that is a clock, not data, so the screen now re-derives the status
 * from `lastPositionAt` on a local tick and asks the api for nothing. Movement itself still arrives
 * over the socket.
 */
export function useVehicles() {
  ensureVehicleFeed();
  const { data, loading, reload } = useResource<Vehicle[]>(VEHICLES_KEY, fetchVehicles);
  const now = useNow(30_000);
  const vehicles = useMemo(() => statusesAt(data ?? [], now), [data, now]);
  const refresh = useCallback(async () => { await reload(); }, [reload]);
  return { vehicles, loading, reload: refresh };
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
