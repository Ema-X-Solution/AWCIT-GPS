'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { dayRange, km } from '@/lib/trip-format';
import { Trip, Vehicle } from '@/lib/types';
import { PowerBadge } from '../ui/PowerBadge';
import { BatteryIcon, IgnitionIcon, StatusBadge } from '../ui/StatusBadge';

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex justify-between gap-4 py-1.5 text-sm"><span className="text-silver-dim">{label}</span><span className="text-white">{value}</span></div>;
}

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

const action = 'rounded-lg bg-navy-800 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-navy-700';

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="min-w-0"><div className="text-xs text-silver-dim">{label}</div><div className="whitespace-nowrap font-semibold text-white">{value}</div></div>;
}

/** Bottom detail panel for the selected vehicle: key numbers plus Trips and Replay shortcuts. */
export function VehicleCard({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) {
  const t = useT();
  const over = vehicle.status === 'moving' && (vehicle.speedKmh ?? 0) > vehicle.speedLimitKmh;
  const distance = useDistanceToday(vehicle.id);
  return (
    <div className="mx-auto w-full max-w-4xl rounded-2xl border border-navy-700 bg-navy-900/95 p-4 shadow-2xl backdrop-blur">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="w-full min-w-40 sm:w-auto sm:flex-1">
          <div className="flex items-center gap-2 text-lg font-bold text-white">{vehicle.name}<IgnitionIcon on={vehicle.ignition} /><BatteryIcon pct={vehicle.batteryPct} /></div>
          <div className="flex items-center gap-3"><StatusBadge status={vehicle.status} />{vehicle.plate && <span className="text-xs text-silver-dim">{vehicle.plate}</span>}</div>
          {vehicle.address && <div className="mt-1 truncate text-xs text-silver-dim" title={vehicle.address}>{vehicle.address}</div>}
        </div>
        <div className="grid w-full grid-cols-2 sm:w-auto sm:flex-[3] gap-x-6 gap-y-2 sm:grid-cols-4">
          <Stat label={t.vehicle.speed} value={<span className={over ? 'text-gold' : ''}>{Math.round(vehicle.speedKmh ?? 0)} {t.vehicle.kmh}</span>} />
          <Stat label={t.vehicle.distanceToday} value={distance === null ? '—' : `${km(distance)} ${t.trips.km}`} />
          <Stat label={t.vehicle.limit} value={`${vehicle.speedLimitKmh} ${t.vehicle.kmh}`} />
          <Stat label={t.vehicle.lastUpdate} value={timeAgo(vehicle.lastPositionAt, t)} />
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <Link href={`/trips?vehicle=${vehicle.id}`} className={`${action} flex-1 sm:flex-none`}>{t.vehicle.trips}</Link>
          <Link href={`/trips?vehicle=${vehicle.id}&replay=1`} className={`${action} flex-1 sm:flex-none`}>{t.vehicle.replay}</Link>
          <button onClick={onClose} className="px-2 text-xl leading-none text-silver-dim hover:text-silver" aria-label="close">×</button>
        </div>
      </div>
      {(vehicle.power?.source === 'vehicle' || vehicle.power?.source === 'battery') && (
        <div className="mt-3 border-t border-navy-800 pt-2"><PowerBadge power={vehicle.power} /></div>
      )}
    </div>
  );
}
