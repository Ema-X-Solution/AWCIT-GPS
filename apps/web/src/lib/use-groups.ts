'use client';
import { useEffect, useState } from 'react';
import { api } from './api';
import { VehicleFilter, lastSeenParams } from '@/components/vehicles/filter/vehicleFilter';

export interface VehicleGroup {
  id: string;
  name: string;
  memberCount: number;
  memberIds: string[];
  /** How many of the group's vehicles pass the filter; the api only sends it when one is applied. */
  matchedCount?: number;
  /** «الجهة/الشركة»: whose vehicles these are on the partner's side. */
  entity: string | null;
  /** The switch that sends this group's vehicles to PB (Electron AVL). */
  electronEnabled: boolean;
  updatedAt?: string;
}

/**
 * The groups, with the counts the api recomputes under the same filter the list uses, so a
 * group header can never claim a number the rows below it do not show.
 */
export function useGroups(filter: VehicleFilter) {
  const [groups, setGroups] = useState<VehicleGroup[]>([]);
  const [loading, setLoading] = useState(true);

  const params = new URLSearchParams();
  if (filter.states.length) params.set('state', filter.states.join(','));
  // The last-contact unit and parameter names live in one adapter, never here.
  for (const [key, value] of Object.entries(lastSeenParams(filter))) params.set(key, value);
  const query = params.toString();

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api<VehicleGroup[]>(`/vehicles/groups${query ? `?${query}` : ''}`)
      .then((rows) => { if (alive) setGroups(rows); })
      .catch(() => { if (alive) setGroups([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [query]);

  return { groups, loading };
}
