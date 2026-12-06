'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { dayRange, km } from '@/lib/trip-format';
import { Trip, Vehicle } from '@/lib/types';
import { PowerBadge } from '../ui/PowerBadge';
import { ChevronIcon, GaugeIcon } from '../ui/icons';

/** Total distance of today's trips for one vehicle, from the existing trips endpoint. */
function useDistanceToday(vehicleId: string): number | null {
  const [meters, setMeters] = useState<number | null>(null);
  useEffect(() => {
    setMeters(null);
    const { from, to } = dayRange(new Date().toLocaleDateString('sv-SE'));
    api<Trip[]>(`/vehicles/${vehicleId}/trips?from=${from}&to=${to}`)
      .then((trips) => setMeters(trips.reduce((sum, trip) => sum + trip.distanceM, 0)))
      .catch(() => setMeters(null));
  }, [vehicleId]);
  return meters;
}

function Stat({ label, value, icon }: { label: string; value: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="min-w-0 px-3 py-2">
      <div className="flex items-center gap-1 text-[11px] text-ink-dim">{icon}{label}</div>
      <div className="mt-0.5 truncate text-[13.5px] font-bold text-ink">{value}</div>
    </div>
  );
}

/** The selected vehicle's live numbers, in the second card at the bottom of the map. */
export function VehicleStatsCard({ vehicle, className = '' }: { vehicle: Vehicle; className?: string }) {
  const t = useT();
  const distance = useDistanceToday(vehicle.id);
  const [open, setOpen] = useState(true);
  const over = vehicle.status === 'moving' && (vehicle.speedKmh ?? 0) > vehicle.speedLimitKmh;
  return (
    <div className={`w-full rounded-2xl bg-shell shadow-2xl ring-1 ring-line md:w-[20rem] ${className}`}>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-bold text-ink">{t.vehicle.data}</span>
        <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={t.vehicle.data}
          className="grid size-6 place-items-center rounded-md text-ink-dim hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className={`size-4 transition ${open ? '-rotate-90' : 'rotate-90'}`} />
        </button>
      </div>
      {open && (
        <div className="grid grid-cols-2 divide-x divide-line [&>*:nth-child(n+3)]:border-t [&>*:nth-child(n+3)]:border-line rtl:divide-x-reverse">
          <Stat label={t.vehicle.speed} icon={<GaugeIcon className="size-3.5" />}
            value={<span className={over ? 'text-gold' : ''}>{Math.round(vehicle.speedKmh ?? 0)} {t.vehicle.kmh}</span>} />
          <Stat label={t.vehicle.distanceToday} value={distance === null ? '—' : `${km(distance)} ${t.trips.km}`} />
          <Stat label={t.vehicle.limit} value={`${vehicle.speedLimitKmh} ${t.vehicle.kmh}`} />
          <Stat label={t.vehicle.battery} value={vehicle.batteryPct === null ? '—' : `${vehicle.batteryPct}%`} />
          <Stat label={t.vehicle.ignition} value={vehicle.ignition === null ? '—' : vehicle.ignition ? t.vehicle.on : t.vehicle.off} />
          <Stat label={t.vehicle.power} value={<PowerBadge power={vehicle.power} />} />
        </div>
      )}
    </div>
  );
}
