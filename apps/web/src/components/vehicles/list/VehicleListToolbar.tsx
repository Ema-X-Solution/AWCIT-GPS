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

/** The four tools above the list, in the platform's order: add, full view, filter, search. */
export function VehicleListToolbar({ groups, filter, onFilter, query, onQuery, onAdd }: Props) {
  const t = useT();
  return (
    <div className="flex h-14 shrink-0 items-center gap-1.5 border-b border-line px-2.5">
      {onAdd && (
        <button type="button" onClick={onAdd} title={t.list.add} aria-label={t.list.add}
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-4" />
        </button>
      )}
      <Link href="/vehicles/table" title={t.table.open} aria-label={t.list.fullView}
        className="grid size-8 shrink-0 place-items-center rounded-lg bg-shell text-ink-dim ring-1 ring-line transition hover:bg-shell-2 hover:text-ink">
        <ListIcon className="size-4" />
      </Link>
      <VehicleFilterButton filter={filter} groups={groups} onChange={onFilter} />
      <div className="relative min-w-0 flex-1">
        <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
        <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t.list.search}
          className="h-8 w-full rounded-full bg-shell-2 ps-3 pe-8 text-[12px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand" />
      </div>
    </div>
  );
}
