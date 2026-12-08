'use client';
import { useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { FunnelIcon } from '../../ui/icons';
import { Popover } from '../../ui/Popover';
import type { VehicleGroup } from '@/lib/use-groups';
import { VehicleFilter, activeCount } from './vehicleFilter';
import { VehicleFilterPanel } from './VehicleFilterPanel';

interface Props {
  filter: VehicleFilter;
  /** The groups the popup's picker offers. */
  groups: VehicleGroup[];
  onChange: (next: VehicleFilter) => void;
  className?: string;
  /** Bare form for sitting inside the search box: no box, no border, no background. */
  bare?: boolean;
}

/** The funnel in the list and table toolbars, with a badge for how many conditions are on. */
export function VehicleFilterButton({ filter, groups, onChange, className = '', bare = false }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const count = activeCount(filter);

  return (
    <>
      <button ref={button} type="button" onClick={() => setOpen((o) => !o)} title={t.filter.open} aria-label={t.filter.open}
        aria-expanded={open} aria-haspopup="dialog"
        className={bare
          ? `relative grid h-8 w-9 shrink-0 place-items-center rounded-[10px] border-0 bg-transparent px-3 py-1.5 text-[#6B7485] ${className}`
          : `relative grid size-8 shrink-0 place-items-center rounded-lg transition ${open || count ? 'bg-brand-soft text-brand-ink' : 'bg-shell text-ink-dim ring-1 ring-line hover:bg-shell-2 hover:text-ink'} ${className}`}>
        <FunnelIcon className={bare ? 'size-3' : 'size-4'} />
        {count > 0 && (
          <span className="absolute -end-1 -top-1 grid min-w-4 place-items-center rounded-full bg-brand px-1 text-[9.5px] font-bold leading-4 text-white">{count}</span>
        )}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={button} label={t.filter.title}>
        <VehicleFilterPanel filter={filter} groups={groups} onClose={() => setOpen(false)}
          onApply={(next) => { onChange(next); setOpen(false); }} />
      </Popover>
    </>
  );
}
