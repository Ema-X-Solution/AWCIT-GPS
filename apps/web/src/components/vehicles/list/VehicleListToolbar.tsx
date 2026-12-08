'use client';
import Link from 'next/link';
import { useT } from '@/lib/i18n';
import { ListIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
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
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-2">
      <div className="relative min-w-0 flex-1">
        <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t.list.search}
          className="h-[34px] w-full rounded-[20px] bg-[#F3F5F7] ps-9 pe-11 text-[12px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand" />
        <SearchIcon className="pointer-events-none absolute start-3 top-1/2 size-3 -translate-y-1/2 text-ink-dim" />
        {/* No transform here: it would turn the popover into a child box and push it off the screen. */}
        <div className="absolute inset-y-0 end-0.5 flex items-center">
          <VehicleFilterButton filter={filter} groups={groups} onChange={onFilter} />
        </div>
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
