'use client';
import { useT } from '@/lib/i18n';
import { PowerState } from '@/lib/types';

/** Volts with one decimal: 12400 mV reads as "12.4". */
export const volts = (v: number): string => v.toFixed(1);

function BoltIcon({ color }: { color: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill={color} aria-hidden>
      <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z" />
    </svg>
  );
}

function CellIcon({ color }: { color: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" aria-hidden>
      <rect x="2" y="8" width="17" height="9" rx="2" /><path d="M22 11v3" />
    </svg>
  );
}

/**
 * Power source of the tracker: the vehicle's supply (green) or its own back-up
 * cell (gold, meaning the vehicle supply is gone). Nothing at all when the
 * device has not reported the voltages, so missing data never reads as a cut.
 */
export function PowerBadge({ power }: { power?: PowerState }) {
  const t = useT();
  if (!power || power.source === 'unknown') return null;
  const onVehicle = power.source === 'vehicle';
  const color = onVehicle ? '#2fd28a' : '#f2b632';
  const parts = [onVehicle ? t.vehicle.powerVehicle : t.vehicle.powerInternal];
  const voltage = onVehicle ? power.externalVoltageV : power.batteryVoltageV;
  if (voltage !== null) parts.push(`${volts(voltage)} ${t.vehicle.volt}`);
  if (!onVehicle && power.batteryLevelPct !== null) parts.push(`${Math.round(power.batteryLevelPct)}%`);
  const text = parts.join(' · ');
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs"
      style={{ borderColor: `${color}55`, color }}
      title={text}
      data-power-source={power.source}
    >
      {onVehicle ? <BoltIcon color={color} /> : <CellIcon color={color} />}
      {text}
    </span>
  );
}
