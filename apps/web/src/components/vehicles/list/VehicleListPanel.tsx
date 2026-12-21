'use client';
import { useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { Vehicle } from '@/lib/types';
import type { VehicleGroup } from '@/lib/use-groups';
import { FilterChips } from '../filter/FilterChips';
import { VehicleFilter, isFiltered } from '../filter/vehicleFilter';
import { vehicleMenuItems } from '../menu/vehicleMenuItems';
import { VehicleGroupSection } from './VehicleGroupSection';
import { GroupChip } from './GroupChip';
import { VehicleRow } from './VehicleRow';
import { VehicleListToolbar } from './VehicleListToolbar';
import { buildSections } from './groupSections';
import { ListSkeleton } from '../../ui/Skeleton';
import { useCollapsedGroups } from './useCollapsedGroups';

interface Props {
  /** The vehicles the list shows: the live feed already narrowed by the filter. */
  vehicles: Vehicle[];
  /** How many the feed holds, so the counter can say "12 من 100" while a filter is on. */
  total: number;
  groups: VehicleGroup[];
  filter: VehicleFilter;
  onFilter: (next: VehicleFilter) => void;
  query: string;
  onQuery: (next: string) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAdd?: () => void;
  /** The group switch writes the same per-vehicle switches the rows write, all of them at once. */
  onToggleGroupMap: (ids: string[], visible: boolean) => void;
  /** Vehicles switched off in the list: they stay off the map. */
  hiddenVehicles: string[];
  onToggleVehicle: (id: string) => void;
  onAddGroup?: () => void;
  onFollow?: (id: string) => void;
  onEdit?: (id: string) => void;
  /** Opens the vehicle's own window; the panel passes it so the row menu can carry «تفاصيل». */
  onDetails?: (id: string) => void;
  loading: boolean;
}

/** The floating panel: the tools, the applied conditions, the counter and the list grouped by group. */
export function VehicleListPanel({
  vehicles, total, groups, filter, onFilter, query, onQuery, selectedId, onSelect, onAdd, onFollow, onEdit, onDetails, loading,
  onToggleGroupMap, hiddenVehicles, onToggleVehicle, onAddGroup,
}: Props) {
  const t = useT();
  const { collapsed, toggle } = useCollapsedGroups();
  // The folder chip groups the list or flattens it; the platform keeps it on by default.
  const [grouped, setGrouped] = useState(true);
  const filtered = isFiltered(filter) || query.trim() !== '';
  const sections = useMemo(() => buildSections(vehicles, groups, {
    // The api's counts cover the states and the last-contact range only, and they are the truth
    // for the rows until the search box narrows the list further.
    useServerCounts: query.trim() === '' && (filter.states.length > 0 || filter.online !== null || filter.offline !== null),
  }), [vehicles, groups, filter, query]);
  const menuFor = (v: Vehicle) => vehicleMenuItems(v, t, { onEdit, onFollow, onDetails });
  const clear = () => {
    onFilter({ ...filter, states: [], online: null, offline: null, group: null, q: '' });
    onQuery('');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <VehicleListToolbar filter={filter} onFilter={onFilter} groups={groups} query={query} onQuery={onQuery} onAdd={onAdd} />
      {/* The counter and the folder share one row: the counter on the start edge, the folder on the other. */}
      <div className="flex shrink-0 items-center gap-2 px-2.5 py-1.5 text-[11px] text-ink-dim">
        <span className="rounded-full bg-shell-2 px-2 py-0.5 font-semibold text-ink">{t.list.count(vehicles.length)}</span>
        {filtered && <span className="truncate">{t.list.ofTotal(total)}</span>}
        <span className="ms-auto shrink-0">
          <GroupChip on={grouped} onToggle={() => setGrouped((g) => !g)} />
        </span>
      </div>
      <FilterChips filter={filter} onChange={onFilter} />

      <div className="border-b border-line" />

      <ul className="min-h-0 flex-1 overflow-y-auto p-2">
        {loading && <ListSkeleton rows={6} />}
        {!loading && vehicles.length === 0 && (
          <li className="flex flex-col items-center gap-2 p-6 text-center">
            <span className="text-[12.5px] text-ink-dim">{filtered ? t.list.emptyFiltered : t.list.empty}</span>
            {filtered && (
              <button type="button" onClick={clear}
                className="rounded-lg bg-brand-soft px-3 py-1.5 text-[11.5px] font-semibold text-brand-ink transition hover:bg-shell-3">
                {t.list.clearFilter}
              </button>
            )}
          </li>
        )}
        {!loading && !grouped && vehicles.map((v) => (
          <VehicleRow key={v.id} vehicle={v} selected={selectedId === v.id} onSelect={() => onSelect(v.id)}
            visible={!hiddenVehicles.includes(v.id)} onToggleVisible={() => onToggleVehicle(v.id)} menu={menuFor(v)} />
        ))}
        {!loading && grouped && sections.map((section) => (
          <VehicleGroupSection key={section.id} section={section} open={!collapsed.includes(section.id)}
            onToggle={() => toggle(section.id)} selectedId={selectedId} onSelect={onSelect} menuFor={menuFor}
            onToggleMap={(visible) => onToggleGroupMap(section.rows.map((r) => r.id), visible)}
            hiddenVehicles={hiddenVehicles} onToggleVehicle={onToggleVehicle}
            onAddGroup={onAddGroup} />
        ))}
      </ul>
    </div>
  );
}
