'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useVehicles } from '@/lib/use-vehicles';
import { Vehicle, VehicleStatus } from '@/lib/types';
import { RowMenu, MenuAction } from '../ui/RowMenu';
import { STATUS_COLOR } from '../ui/StatusBadge';
import { ChevronIcon, GaugeIcon, PlusIcon } from '../ui/icons';
import { VehicleDialog } from './VehicleDialog';
import { STATUS_ORDER, StatusFilter } from './StatusFilter';

const iso = (d: Date) => d.toISOString();

/** The three trip-history shortcuts, worked out at click time. */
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

/**
 * The vehicles screen the map panel's filter opens, laid out the way the platform AWCIT compares us
 * with does it: a status dropdown with a checkbox popover over a table, and the filter kept in the URL.
 */
export function VehiclesPage() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const statuses = useMemo(
    () => (params.get('status') ?? '').split(',').filter((s): s is VehicleStatus => STATUS_ORDER.includes(s as VehicleStatus)),
    [params]);
  const { vehicles, loading } = useVehicles();
  const [query, setQuery] = useState('');
  const [addOpen, setAddOpen] = useState(false);

  const shown = useMemo(() => vehicles.filter((v) =>
    (statuses.length === 0 || statuses.includes(v.status)) &&
    `${v.name} ${v.plate ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())), [vehicles, statuses, query]);

  const apply = (next: VehicleStatus[]) =>
    router.push(next.length ? `/vehicles?status=${next.join(',')}` : '/vehicles');

  const menuItems = (v: Vehicle): MenuAction[] => {
    const r = historyRanges();
    return [
      { key: 'hour', label: t.menu.lastHour, href: tripsHref(v.id, r.lastHour) },
      { key: 'today', label: t.menu.today, href: tripsHref(v.id, r.today) },
      { key: 'yesterday', label: t.menu.yesterday, href: tripsHref(v.id, r.yesterday) },
      { key: 'commands', label: t.menu.commands, soon: true },
      { key: 'follow', label: t.menu.follow, href: `/?follow=${v.id}` },
      { key: 'share', label: t.menu.share, soon: true },
    ];
  };

  return (
    <div className="mx-auto h-full max-w-6xl overflow-y-auto p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-ink">{t.list.title}</h1>
        <span className="rounded-full bg-shell px-2 py-0.5 text-[11.5px] font-semibold text-ink-dim ring-1 ring-line">{t.list.count(shown.length)}</span>
        <button type="button" onClick={() => setAddOpen(true)}
          className="ms-auto flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-4" />{t.list.add}
        </button>
        <Link href="/" className="flex items-center gap-1.5 rounded-xl bg-shell px-3 py-2 text-[12.5px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-2">
          <ChevronIcon className="size-4 rotate-180 rtl:rotate-0" />{t.list.backToMap}
        </Link>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.list.search}
          className="min-w-0 flex-1 rounded-xl bg-shell px-3 py-2 text-[13px] text-ink outline-none ring-1 ring-line placeholder:text-ink-dim focus:ring-brand sm:max-w-xs" />
        <StatusFilter value={statuses} onApply={apply} />
      </div>

      <div className="overflow-hidden rounded-2xl bg-shell ring-1 ring-line">
        {loading ? <p className="p-6 text-sm text-ink-dim">{t.common.loading}</p>
          : shown.length === 0 ? <p className="p-10 text-center text-sm text-ink-dim">{t.list.empty}</p>
          : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="bg-shell-2 text-[11.5px] font-semibold text-ink-dim">
                  <th className="px-3 py-2.5 text-start">{t.list.vehicleCol}</th>
                  <th className="px-3 py-2.5 text-start">{t.vehicle.state}</th>
                  <th className="px-3 py-2.5 text-start">{t.vehicle.plate}</th>
                  <th className="px-3 py-2.5 text-start">{t.vehicle.speed}</th>
                  <th className="px-3 py-2.5 text-start">{t.vehicle.lastUpdate}</th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((v) => (
                  <tr key={v.id} className="transition hover:bg-shell-2">
                    <td className="px-3 py-2.5">
                      <span className="font-bold text-ink">{v.name}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="flex items-center gap-1.5 text-[11.5px] text-ink-dim">
                        <span className="size-2 shrink-0 rounded-full ring-1 ring-ink/25" style={{ background: STATUS_COLOR[v.status] }} aria-hidden />
                        {t.status[v.status]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-ink-dim"><span dir="auto">{v.plate ?? '—'}</span></td>
                    <td className="px-3 py-2.5 text-ink-dim">
                      <span className="flex items-center gap-1">
                        <GaugeIcon className="size-3.5" />{Math.round(v.speedKmh ?? 0)} {t.vehicle.kmh}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-ink-dim">{timeAgo(v.lastPositionAt, t)}</td>
                    <td className="px-2 py-1.5">
                      <RowMenu label={t.menu.label} soonLabel={t.nav.soon} items={menuItems(v)} className="ms-auto" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      <VehicleDialog open={addOpen} vehicle={null} onClose={() => setAddOpen(false)}
        onSaved={() => { setAddOpen(false); router.refresh(); }} />
    </div>
  );
}
