'use client';
import { useMemo, useState } from 'react';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Vehicle, VehicleStatus } from '@/lib/types';
import { BatteryIcon, IgnitionIcon, StatusBadge } from '../ui/StatusBadge';

type Filter = 'all' | VehicleStatus;
const FILTERS: Filter[] = ['all', 'moving', 'idle', 'stopped', 'offline'];

interface Props { vehicles: Vehicle[]; selectedId: string | null; onSelect: (id: string) => void }

export function VehicleList({ vehicles, selectedId, onSelect }: Props) {
  const t = useT();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');

  const shown = useMemo(() => vehicles.filter((v) =>
    (filter === 'all' || v.status === filter) &&
    `${v.name} ${v.plate ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())), [vehicles, filter, query]);

  const count = (f: Filter) => (f === 'all' ? vehicles.length : vehicles.filter((v) => v.status === f).length);

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-navy-700 p-3">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.list.search}
          className="w-full rounded-lg border border-navy-700 bg-navy-950 px-3 py-2 text-sm outline-none focus:border-electric" />
        {/* Five states with their full names, so the buttons wrap on narrow sidebars. */}
        <div className="grid grid-cols-3 gap-1 text-xs">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setFilter(f)}
              className={`rounded-md px-1.5 py-1.5 leading-tight ${filter === f ? 'bg-electric text-white' : 'bg-navy-800 hover:bg-navy-700'}`}>
              {f === 'all' ? t.list.all : t.status[f]} ({count(f)})
            </button>
          ))}
        </div>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 && <li className="p-6 text-center text-sm text-silver-dim">{t.list.empty}</li>}
        {shown.map((v) => (
          <li key={v.id}>
            <button onClick={() => onSelect(v.id)}
              className={`w-full border-b border-navy-800 px-4 py-3 text-start transition hover:bg-navy-800 ${selectedId === v.id ? 'bg-navy-800' : ''}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 font-semibold text-white"><span className="truncate">{v.name}</span><IgnitionIcon on={v.ignition} /><BatteryIcon pct={v.batteryPct} /></span>
                <span className="shrink-0 text-xs text-silver-dim">{v.status === 'moving' ? `${Math.round(v.speedKmh ?? 0)} ${t.vehicle.kmh} · ` : ''}{timeAgo(v.lastPositionAt, t)}</span>
              </div>
              {/* Status on its own line: the state names are long in Arabic. */}
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-silver-dim">
                <span className="truncate">{v.plate ?? ''}</span>
                <StatusBadge status={v.status} />
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
