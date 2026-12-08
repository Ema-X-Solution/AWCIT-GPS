'use client';
import { useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { DownloadIcon, FunnelIcon, GearIcon, RefreshIcon, SearchIcon } from '@/components/ui/icons';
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
  onRefresh: () => void;
  onExport: () => void;
  onOpenSettings: () => void;
  exporting: boolean;
}

/** The tools above the table: status, group, the gear menu, and the search box. */
export function VehiclesTableToolbar({ filter, onFilter, groups, query, onQuery, onRefresh, onExport, onOpenSettings, exporting }: Props) {
  const t = useT();
  const statusBtn = useRef<HTMLButtonElement>(null);
  const gearBtn = useRef<HTMLButtonElement>(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [gearOpen, setGearOpen] = useState(false);
  const pill = 'flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-shell px-3 text-[12px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-2';
  const item = 'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-[12px] text-ink transition hover:bg-shell-2';

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-shell px-3 py-2.5">
      <button ref={statusBtn} type="button" onClick={() => setStatusOpen((o) => !o)} className={pill}>
        <FunnelIcon className="size-3.5 text-ink-dim" />
        {filter.states.length ? `${t.table.chooseStatus} (${filter.states.length})` : t.table.chooseStatus}
      </button>
      <Popover open={statusOpen} onClose={() => setStatusOpen(false)} anchor={statusBtn} label={t.table.chooseStatus} width={420}>
        <div className="p-3">
          <StatusMultiSelect value={filter.states} onChange={(states) => onFilter({ ...filter, states })} />
        </div>
      </Popover>

      <select value={filter.group ?? ''} onChange={(e) => onFilter({ ...filter, group: e.target.value === '' ? null : e.target.value })}
        aria-label={t.table.chooseGroup} className={`${pill} pe-2`}>
        <option value="">{t.table.allGroups}</option>
        <option value="none">{t.filter.noGroup}</option>
        {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </select>

      <button ref={gearBtn} type="button" onClick={() => setGearOpen((o) => !o)} aria-label={t.table.settings}
        className="grid size-9 shrink-0 place-items-center rounded-lg bg-shell text-ink-dim ring-1 ring-line transition hover:bg-shell-2 hover:text-ink">
        <GearIcon className="size-4" />
      </button>
      <Popover open={gearOpen} onClose={() => setGearOpen(false)} anchor={gearBtn} label={t.table.settings} width={200}>
        <div className="p-1.5">
          <button type="button" className={item} onClick={() => { setGearOpen(false); onOpenSettings(); }}>
            <GearIcon className="size-3.5 text-ink-dim" />{t.table.settings}
          </button>
          <button type="button" className={item} disabled={exporting} onClick={() => { setGearOpen(false); onExport(); }}>
            <DownloadIcon className="size-3.5 text-ink-dim" />{t.table.export}
          </button>
          <button type="button" className={item} onClick={() => { setGearOpen(false); onRefresh(); }}>
            <RefreshIcon className="size-3.5 text-ink-dim" />{t.table.refresh}
          </button>
        </div>
      </Popover>

      <div className="relative ms-auto min-w-[12rem] flex-1 sm:max-w-xs">
        <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
        <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t.list.search}
          className="h-9 w-full rounded-full bg-shell-2 ps-3 pe-8 text-[12px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand" />
      </div>
    </div>
  );
}
