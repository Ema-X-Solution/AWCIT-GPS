import { useT } from '@/lib/i18n';
import { VehicleStatus } from '@/lib/types';

export const STATUS_COLOR: Record<VehicleStatus, string> = {
  moving: '#008000',
  idle: '#f2b632',
  stopped: '#FF0000',
  offline: '#333333',
  // The two states the filter knows that the old badge did not: a switched-off device and an expired SIM.
  disabled: '#7b8798',
  expired: '#b46bd4',
};

export function StatusBadge({ status }: { status: VehicleStatus }) {
  const t = useT();
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs">
      <span className="size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[status] }} />
      {t.status[status]}
    </span>
  );
}

/** Battery icon with the device level: red when low, gold mid, green high, hidden when unknown. */
export function BatteryIcon({ pct }: { pct: number | null }) {
  const t = useT();
  if (pct === null) return null;
  const color = pct <= 20 ? '#f26d6d' : pct <= 50 ? '#f2b632' : '#2fd28a';
  return (
    <span className="inline-flex items-center gap-1 text-xs" style={{ color }} aria-label={`${t.vehicle.battery} ${pct}%`}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round">
        <rect x="2" y="8" width="17" height="9" rx="2" /><path d="M22 11v3" />
        <rect x="4" y="10" width={Math.max(1.5, (Math.min(pct, 100) / 100) * 13)} height="5" rx="1" fill={color} stroke="none" />
      </svg>
      {pct}%
    </span>
  );
}

/** Small key icon: gold when the ignition is on, dim when off, hidden when unknown. */
export function IgnitionIcon({ on }: { on: boolean | null }) {
  const t = useT();
  if (on === null) return null;
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={on ? '#f2b632' : '#6b7690'} strokeWidth="2" strokeLinecap="round" aria-label={on ? t.vehicle.on : t.vehicle.off}>
      <circle cx="8" cy="15" r="4" /><path d="M11 12 20 3M17 6l3 3" />
    </svg>
  );
}
