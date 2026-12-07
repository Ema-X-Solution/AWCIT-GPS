'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Vehicle, VehicleStatus } from '@/lib/types';
import { RowMenu, MenuAction } from '../ui/RowMenu';
import { BatteryIcon, IgnitionIcon, STATUS_COLOR } from '../ui/StatusBadge';
import { GaugeIcon, ListIcon, PlusIcon, SlidersIcon } from '../ui/icons';

const iso = (d: Date) => d.toISOString();

/** The three trip-history shortcuts in the row menu, worked out at click time. */
function historyRanges() {
  const now = new Date();
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  return {
    lastHour: { from: iso(new Date(now.getTime() - 3_600_000)), to: iso(now) },
    today: { from: iso(today), to: iso(now) },
    yesterday: { from: iso(yesterday), to: iso(new Date(today.getTime() - 1)) },
  };
}

const tripsHref = (id: string, range: { from: string; to: string }) =>
  `/trips?vehicle=${id}&from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;

interface Props {
  vehicles: Vehicle[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Opens the add-vehicle dialog; only admins get the button. */
  onAdd?: () => void;
  /** Keep the map centred on this vehicle. */
  onFollow?: (id: string) => void;
  /** Open the add/edit dialog on this vehicle. */
  onEdit?: (id: string) => void;
}

/** Search, the five status filters and the vehicle rows, all in the light panel beside the map. */
export function VehicleList({ vehicles, selectedId, onSelect, onAdd, onFollow, onEdit }: Props) {
  const t = useT();
  const [query, setQuery] = useState('');

  const shown = useMemo(() => vehicles.filter((v) =>
    `${v.name} ${v.plate ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())), [vehicles, query]);

  const menuItems = (v: Vehicle): MenuAction[] => {
    const r = historyRanges();
    return [
      { key: 'edit', label: t.menu.edit, onSelect: () => onEdit?.(v.id) },
      { key: 'hour', label: t.menu.lastHour, href: tripsHref(v.id, r.lastHour) },
      { key: 'today', label: t.menu.today, href: tripsHref(v.id, r.today) },
      { key: 'yesterday', label: t.menu.yesterday, href: tripsHref(v.id, r.yesterday) },
      { key: 'commands', label: t.menu.commands, soon: true },
      { key: 'follow', label: t.menu.follow, onSelect: () => onFollow?.(v.id) },
      { key: 'share', label: t.menu.share, soon: true },
    ];
  };

  return (
    <div className="flex h-full flex-col">
      {/* One toolbar row, as on the platform we compare with: add, full view, filter, search. */}
      <div className="flex h-14 shrink-0 items-center gap-1.5 border-b border-line px-2.5">
        {onAdd && (
          <button type="button" onClick={onAdd} title={t.list.add} aria-label={t.list.add}
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand text-white transition hover:bg-brand-strong">
            <PlusIcon className="size-4" />
          </button>
        )}
        <Link href="/vehicles" title={t.list.fullView} aria-label={t.list.fullView}
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-shell text-ink-dim ring-1 ring-line transition hover:bg-shell-2 hover:text-ink">
          <ListIcon className="size-4" />
        </Link>
        {/* The filter opens the vehicles page, where the status filter lives, as on the platform we compare with. */}
        <Link href="/vehicles" title={t.list.filters} aria-label={t.list.filters}
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-shell text-ink-dim ring-1 ring-line transition hover:bg-shell-2 hover:text-ink">
          <SlidersIcon className="size-4" />
        </Link>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.list.search}
          className="h-8 min-w-0 flex-1 rounded-lg bg-shell-2 px-2.5 text-[12px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand" />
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
                className={`group flex cursor-pointer items-start gap-2 border-b border-line px-2.5 py-1.5 transition ${selected ? 'bg-brand-soft' : 'hover:bg-shell-2'}`}>
                {/* First in the row, so it sits on the right in Arabic and on the left in English. */}
                <input type="checkbox" checked={selected} onChange={() => onSelect(v.id)} onClick={(e) => e.stopPropagation()}
                  aria-label={`${t.list.select} ${v.name}`}
                  className="mt-0.5 size-4 shrink-0 cursor-pointer rounded accent-brand" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[v.status] }} aria-hidden />
                    <span className="truncate text-[12.5px] font-bold text-ink">{v.name}</span>
                    <IgnitionIcon on={v.ignition} />
                    <BatteryIcon pct={v.batteryPct} />
                    {v.status === 'moving' && (
                      <span className="ms-auto flex shrink-0 items-center gap-1 text-[10.5px] text-ink-dim">
                        <GaugeIcon className="size-3.5" />{Math.round(v.speedKmh ?? 0)} {t.vehicle.kmh}
                      </span>
                    )}
                  </div>
                  <div className="mt-px flex items-center gap-1.5 text-[10.5px] text-ink-dim">
                    <span className="truncate">{v.plate ?? '—'}</span>
                    <span className="truncate">· {t.status[v.status]}</span>
                    <span className="ms-auto shrink-0">{timeAgo(v.lastPositionAt, t)}</span>
                  </div>
                </div>
                <RowMenu label={t.menu.label} soonLabel={t.nav.soon} items={menuItems(v)}
                  className="mt-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100" />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
