import { t } from '@/lib/i18n';
import { VehicleStatus } from '@/lib/types';

export const STATUS_COLOR: Record<VehicleStatus, string> = {
  moving: '#2fd28a',
  stopped: '#f2b632',
  offline: '#6b7690',
};

export function StatusBadge({ status }: { status: VehicleStatus }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className="size-2 rounded-full" style={{ background: STATUS_COLOR[status] }} />
      {t.status[status]}
    </span>
  );
}

/** Small key icon: gold when the ignition is on, dim when off, hidden when unknown. */
export function IgnitionIcon({ on }: { on: boolean | null }) {
  if (on === null) return null;
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={on ? '#f2b632' : '#6b7690'} strokeWidth="2" strokeLinecap="round" aria-label={on ? t.vehicle.on : t.vehicle.off}>
      <circle cx="8" cy="15" r="4" /><path d="M11 12 20 3M17 6l3 3" />
    </svg>
  );
}
