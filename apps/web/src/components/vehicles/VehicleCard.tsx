'use client';
import Link from 'next/link';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';
import { PowerBadge } from '../ui/PowerBadge';
import { STATUS_COLOR } from '../ui/StatusBadge';
import { CarIcon, CloseIcon } from '../ui/icons';

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-[12.5px]">
      <span className="shrink-0 text-ink-dim">{label}</span>
      <span className="min-w-0 text-end font-semibold text-ink">{value}</span>
    </div>
  );
}

/** Bottom detail panel for the selected vehicle: where it is, when, and its trips. */
export function VehicleCard({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) {
  const t = useT();
  const action = 'flex-1 rounded-xl bg-shell-2 px-3 py-2 text-center text-[12.5px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-3';
  return (
    <div className="w-full rounded-2xl bg-shell shadow-2xl ring-1 ring-line md:w-[19rem]">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <span className="size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[vehicle.status] }} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[14px] font-bold text-ink">{vehicle.name}</span>
        <CarIcon className="size-5 shrink-0 text-brand" />
        <button onClick={onClose} aria-label="close"
          className="grid size-6 shrink-0 place-items-center rounded-md text-ink-dim hover:bg-shell-2 hover:text-ink">
          <CloseIcon className="size-4" />
        </button>
      </div>
      <div className="px-3 py-1.5">
        <Row label={t.vehicle.address} value={vehicle.address ?? t.vehicle.none} />
        <Row label={t.vehicle.lastUpdate} value={timeAgo(vehicle.lastPositionAt, t)} />
        <Row label={t.vehicle.plate} value={vehicle.plate ?? '—'} />
        <Row label={t.vehicle.state} value={t.status[vehicle.status]} />
      </div>
      {(vehicle.power?.source === 'vehicle' || vehicle.power?.source === 'battery') && (
        <div className="border-t border-line px-3 py-2"><PowerBadge power={vehicle.power} /></div>
      )}
      <div className="flex gap-2 border-t border-line p-2">
        <Link href={`/trips?vehicle=${vehicle.id}`} className={action}>{t.vehicle.trips}</Link>
        <Link href={`/trips?vehicle=${vehicle.id}&replay=1`} className={action}>{t.vehicle.replay}</Link>
      </div>
    </div>
  );
}
