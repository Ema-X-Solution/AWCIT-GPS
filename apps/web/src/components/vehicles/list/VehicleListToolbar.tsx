'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useT } from '@/lib/i18n';
import { FolderIcon, ListIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
import { VehicleFilterButton } from '../filter/VehicleFilterButton';
import type { VehicleFilter } from '../filter/vehicleFilter';
import type { VehicleGroup } from '@/lib/use-groups';

interface Props {
  groups: VehicleGroup[];
  filter: VehicleFilter;
  onFilter: (next: VehicleFilter) => void;
  query: string;
  onQuery: (next: string) => void;
  /** Only admins get the add button. */
  onAdd?: () => void;
}

/**
 * The row above the list, the way the platform lays it out: the search box opens on the right
 * with the funnel inside its far end, and the add and full-table buttons close the row on the left.
 */
export function VehicleListToolbar({ groups, filter, onFilter, query, onQuery, onAdd }: Props) {
  const t = useT();
  const [groupsOpen, setGroupsOpen] = useState(false);
  const pickGroup = (group: string | null) => { setGroupsOpen(false); onFilter({ ...filter, group }); };
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-2">
      {/* One box, as the platform draws it: the lens and the funnel sit inside it, no divider. */}
      <div className="relative h-[34px] w-[193px] shrink-0 overflow-hidden rounded-[20px] border border-[#DDE3E8] bg-[#F3F5F7]">
        <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t.list.searchShort}
          className="h-full w-full border-0 bg-[#F3F5F7] ps-[33px] pe-[49px] text-[12px] text-ink outline-none placeholder:text-ink-dim" />
        <SearchIcon className="pointer-events-none absolute start-[13px] top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
        <div className="absolute inset-y-0 end-0 flex items-center">
          <VehicleFilterButton bare filter={filter} groups={groups} onChange={onFilter} />
        </div>
      </div>
      {/* The platform's folder chip: 36x24 in #0AA5CA with an 18px white folder, opening the groups. */}
      <div className="relative shrink-0">
        <button type="button" onClick={() => setGroupsOpen((o) => !o)} aria-expanded={groupsOpen}
          aria-label={t.filter.group} title={t.filter.group}
          className="grid h-[24px] w-[36px] place-items-center rounded-[6px] bg-[#0AA5CA] text-white transition hover:brightness-95">
          <FolderIcon className="size-[18px]" />
        </button>
        {groupsOpen && (
          <div className="absolute end-0 top-[30px] z-[2000] w-[190px] overflow-hidden rounded-[10px] bg-shell py-1 shadow-[rgba(48,49,61,0.14)_0_10px_30px] ring-1 ring-line">
            <button type="button" onClick={() => pickGroup(null)}
              className="flex w-full items-center px-3 py-1.5 text-start text-[12px] text-ink hover:bg-shell-2">{t.filter.allGroups}</button>
            <button type="button" onClick={() => pickGroup('none')}
              className="flex w-full items-center px-3 py-1.5 text-start text-[12px] text-ink hover:bg-shell-2">{t.filter.noGroup}</button>
            {groups.map((g) => (
              <button key={g.id} type="button" onClick={() => pickGroup(g.id)}
                className="flex w-full items-center px-3 py-1.5 text-start text-[12px] text-ink hover:bg-shell-2">{g.name}</button>
            ))}
          </div>
        )}
      </div>
      <Link href="/vehicles/table" title={t.table.open} aria-label={t.list.fullView}
        className="grid h-[34px] w-[53px] shrink-0 place-items-center rounded-[8px] text-brand transition hover:bg-shell-2">
        <ListIcon className="size-[15px]" />
      </Link>
      {onAdd && (
        <button type="button" onClick={onAdd} title={t.list.add} aria-label={t.list.add}
          className="grid h-[34px] w-[52px] shrink-0 place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
}
