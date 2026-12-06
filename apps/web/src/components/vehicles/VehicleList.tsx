'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Vehicle, VehicleStatus } from '@/lib/types';
import { BatteryIcon, IgnitionIcon, STATUS_COLOR } from '../ui/StatusBadge';
import { GaugeIcon, SlidersIcon } from '../ui/icons';

type Filter = 'all' | VehicleStatus;
const FILTERS: Filter[] = ['all', 'moving', 'idle', 'stopped', 'offline'];

interface Props { vehicles: Vehicle[]; selectedId: string | null; onSelect: (id: string) => void }

/** Search, the five status filters and the vehicle rows, all in the light panel beside the map. */
export function VehicleList({ vehicles, selectedId, onSelect }: Props) {
  const t = useT();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(true);

  const shown = useMemo(() => vehicles.filter((v) =>
    (filter === 'all' || v.status === filter) &&
    `${v.name} ${v.plate ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())), [vehicles, filter, query]);

  const count = (f: Filter) => (f === 'all' ? vehicles.length : vehicles.filter((v) => v.status === f).length);

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-line p-2.5">
        <div className="flex items-center gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.list.search}
            className="min-w-0 flex-1 rounded-xl bg-shell-2 px-3 py-2.5 text-[13px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand" />
          <button type="button" onClick={() => setFiltersOpen((o) => !o)} title={t.list.filters} aria-label={t.list.filters}
            aria-pressed={filtersOpen}
            className={`grid size-10 shrink-0 place-items-center rounded-xl ring-1 transition ${filtersOpen ? 'bg-brand-soft text-brand-strong ring-brand/30' : 'bg-shell text-ink-dim ring-line hover:bg-shell-2'}`}>
            <SlidersIcon className="size-5" />
          </button>
          <Link href="/settings" title={t.list.add} aria-label={t.list.add}
            className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand text-white shadow-sm transition hover:bg-brand-strong">
            <span className="text-xl leading-none">+</span>
          </Link>
        </div>
        {filtersOpen && (
          <div className="grid grid-cols-3 gap-1 text-[11px]">
            {FILTERS.map((f) => (
              <button key={f} onClick={() => setFilter(f)}
                className={`rounded-lg px-1.5 py-1.5 leading-tight transition ${filter === f ? 'bg-navy-900 text-white' : 'bg-shell-2 text-ink-dim hover:bg-shell-3'}`}>
                {f === 'all' ? t.list.all : t.status[f]} ({count(f)})
              </button>
            ))}
          </div>
        )}
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 && <li className="p-6 text-center text-sm text-ink-dim">{t.list.empty}</li>}
        {shown.map((v) => {
          const selected = selectedId === v.id;
          return (
            <li key={v.id}>
              <div role="button" tabIndex={0} onClick={() => onSelect(v.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(v.id); } }}
                aria-pressed={selected}
                className={`flex cursor-pointer items-center gap-2.5 border-b border-line px-3 py-2.5 transition ${selected ? 'bg-brand-soft' : 'hover:bg-shell-2'}`}>
                <span className="size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[v.status] }} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-bold text-ink">{v.name}</span>
                    <IgnitionIcon on={v.ignition} />
                    <BatteryIcon pct={v.batteryPct} />
                    {v.status === 'moving' && (
                      <span className="ms-auto flex shrink-0 items-center gap-1 text-[11.5px] text-ink-dim">
                        <GaugeIcon className="size-3.5" />{Math.round(v.speedKmh ?? 0)} {t.vehicle.kmh}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-dim">
                    <span className="truncate">{v.plate ?? '—'}</span>
                    <span className="truncate">· {t.status[v.status]}</span>
                    <span className="ms-auto shrink-0">{timeAgo(v.lastPositionAt, t)}</span>
                  </div>
                </div>
                <input type="checkbox" checked={selected} onChange={() => onSelect(v.id)} onClick={(e) => e.stopPropagation()}
                  aria-label={`${t.list.select} ${v.name}`}
                  className="size-[17px] shrink-0 cursor-pointer rounded accent-brand" />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
