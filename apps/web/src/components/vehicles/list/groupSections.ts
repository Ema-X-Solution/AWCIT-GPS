import type { Vehicle } from '@/lib/types';
import type { VehicleGroup } from '@/lib/use-groups';

export interface VehicleSection {
  /** The group id, or "none" for the vehicles that are in no group. */
  id: string;
  /** Null for the no-group section; the screen words that one itself. */
  name: string | null;
  rows: Vehicle[];
  /** What the header shows: the api's count for the group, or the rows when it has none. */
  count: number;
}

interface Options {
  /**
   * True while a filter the groups endpoint understands (states, last contact) is on and the
   * search box is empty, which is when its count is the truth for the rows below it.
   */
  useServerCounts: boolean;
}

const push = (map: Map<string, Vehicle[]>, key: string, v: Vehicle) => {
  const rows = map.get(key);
  if (rows) rows.push(v); else map.set(key, [v]);
};

/**
 * Splits the filtered list into one section per group, ordered by group name, with the
 * vehicles in no group last, the way the platform's list is grouped. A group whose vehicles
 * all fell to the filter is dropped rather than shown empty, and a vehicle whose group the
 * api did not list still gets a section of its own instead of vanishing from the list.
 */
export function buildSections(vehicles: Vehicle[], groups: VehicleGroup[], { useServerCounts }: Options): VehicleSection[] {
  const known = new Set(groups.map((g) => g.id));
  const byGroup = new Map<string, Vehicle[]>();
  const strays = new Map<string, Vehicle[]>();

  for (const v of vehicles) {
    if (!v.groupId) { push(byGroup, 'none', v); continue; }
    push(known.has(v.groupId) ? byGroup : strays, v.groupId, v);
  }

  const sections: VehicleSection[] = groups
    .map((g) => {
      const rows = byGroup.get(g.id) ?? [];
      const count = useServerCounts && g.matchedCount !== undefined ? g.matchedCount : rows.length;
      return { id: g.id, name: g.name, rows, count };
    })
    .filter((section) => section.rows.length > 0);

  for (const [id, rows] of strays) {
    sections.push({ id, name: rows[0].groupName ?? id, rows, count: rows.length });
  }

  const loose = byGroup.get('none') ?? [];
  if (loose.length) sections.push({ id: 'none', name: null, rows: loose, count: loose.length });
  return sections;
}
