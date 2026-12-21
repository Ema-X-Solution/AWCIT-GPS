'use client';
import { useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { ChevronDownGlyph, PlusGlyph, SearchGlyph } from '@/components/ui/glyphs';
import { Popover } from '@/components/ui/Popover';
import { StatusMultiSelect } from '../filter/StatusMultiSelect';
import type { VehicleFilter } from '../filter/vehicleFilter';
import type { VehicleGroup } from '@/lib/use-groups';

interface Props {
  filter: VehicleFilter;
  onFilter: (next: VehicleFilter) => void;
  groups: VehicleGroup[];
  query: string;
  onQuery: (next: string) => void;
  /** The + at the far end of the row opens the same object form the map's + opens. */
  onAdd: () => void;
}

/** The tools above the table: the search box, status, group, and the + that adds a device. */
export function VehiclesTableToolbar({ filter, onFilter, groups, query, onQuery, onAdd }: Props) {
  const t = useT();
  const statusBtn = useRef<HTMLButtonElement>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  /** The platform's own tool shape: a 34px box, a hairline border, a 10px radius, 12px text. */
  const box = 'flex h-[34px] shrink-0 items-center gap-1.5 rounded-[10px] border border-[#dde3e8] bg-shell px-3 text-[12px] font-medium';

  return (
    <div className="flex flex-wrap items-center gap-2 px-3 pb-3 pt-3">
      <div className="relative h-[34px] w-[250px] shrink-0 max-sm:order-first max-sm:w-full">
        <SearchGlyph className="pointer-events-none absolute start-[11px] top-1/2 size-3 -translate-y-1/2 text-muted" />
        <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t.table.search}
          className="h-[34px] w-full rounded-[10px] bg-shell-2 ps-[30px] pe-3 text-[12px] font-medium text-ink outline-none placeholder:text-muted" />
      </div>

      <button ref={statusBtn} type="button" onClick={() => setStatusOpen((o) => !o)}
        className={`${box} w-[114px] justify-between ${filter.states.length ? 'text-ink' : 'text-muted'}`}>
        <span className="truncate">
          {filter.states.length ? `${t.table.chooseStatus.replace('…', '')} (${filter.states.length})` : t.table.chooseStatus}
        </span>
        <ChevronDownGlyph className="size-[10px] shrink-0 text-muted" />
      </button>
      <Popover open={statusOpen} onClose={() => setStatusOpen(false)} anchor={statusBtn} label={t.table.chooseStatus} width={420}>
        <div className="p-3">
          <StatusMultiSelect value={filter.states} onChange={(states) => onFilter({ ...filter, states })} />
        </div>
      </Popover>

      <select value={filter.group ?? ''} onChange={(e) => onFilter({ ...filter, group: e.target.value === '' ? null : e.target.value })}
        aria-label={t.table.chooseGroup}
        className={`${box} w-[123px] appearance-none ${filter.group ? 'text-ink' : 'text-muted'}`}>
        <option value="">{t.table.chooseGroup}</option>
        <option value="none">{t.filter.noGroup}</option>
        {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>

      <button type="button" onClick={onAdd} title={t.dialog.addTitle} aria-label={t.dialog.addTitle}
        className="ms-auto grid h-[34px] w-[52px] shrink-0 place-items-center rounded-lg bg-[#0aa5ca] text-white transition hover:bg-[#0a94b8]">
        <PlusGlyph className="size-[14px]" />
      </button>
    </div>
  );
}
