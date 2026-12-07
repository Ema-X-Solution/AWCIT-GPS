'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { dayRange, km } from '@/lib/trip-format';
import { Trip, Vehicle } from '@/lib/types';
import { STATUS_COLOR } from '../ui/StatusBadge';
import { CameraIcon, CarIcon, ChevronIcon, EyeIcon, GaugeIcon, PinIcon, WrenchIcon } from '../ui/icons';

/** Today's trips for one vehicle, from the endpoint the trips screen already uses. */
interface DayStats { distanceM: number; stoppedSince: string | null }

function useDayStats(vehicleId: string): DayStats | null {
  const [stats, setStats] = useState<DayStats | null>(null);
  useEffect(() => {
    let alive = true;
    setStats(null);
    const { from, to } = dayRange(new Date().toLocaleDateString('sv-SE'));
    api<Trip[]>(`/vehicles/${vehicleId}/trips?from=${from}&to=${to}`)
      .then((trips) => {
        if (!alive) return;
        const running = trips.some((t) => !t.endedAt);
        const ends = trips.map((t) => t.endedAt).filter((e): e is string => !!e).sort();
        setStats({ distanceM: trips.reduce((sum, t) => sum + t.distanceM, 0), stoppedSince: running ? null : ends.at(-1) ?? null });
      })
      .catch(() => { if (alive) setStats(null); });
    return () => { alive = false; };
  }, [vehicleId]);
  return stats;
}

function Line({ label, value, action }: { label: string; value: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line/60 py-1.5 text-[12px] last:border-0">
      <span className="shrink-0 text-ink-dim">{label}</span>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-end font-semibold text-ink">{value}</span>
        {action}
      </span>
    </div>
  );
}

function Card({ icon, title, dot, children, className = '' }: {
  icon: React.ReactNode; title: string; dot?: string; children: React.ReactNode; className?: string;
}) {
  return (
    <section className={`flex h-[13.5rem] shrink-0 flex-col overflow-hidden rounded-2xl bg-shell shadow-2xl ring-1 ring-line ${className}`}>
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <span className="shrink-0 text-brand">{icon}</span>
        <h3 className="min-w-0 flex-1 truncate text-[13px] font-bold text-ink">{title}</h3>
        {dot && <span className="size-2 shrink-0 rounded-full" style={{ background: dot }} aria-hidden />}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1">{children}</div>
    </section>
  );
}

/** A card that has nothing stored behind it yet: says so, and marks the action as not built. */
function SoonCard({ icon, title, empty, action, soon }: {
  icon: React.ReactNode; title: string; empty: string; action: string; soon: string;
}) {
  return (
    <Card icon={icon} title={title} className="w-[13.5rem]">
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
        <p className="text-[11.5px] text-ink-dim">{empty}</p>
        <button type="button" disabled
          className="flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[11.5px] font-semibold text-ink-dim">
          <span className="text-sm leading-none">+</span>{action}
          <span className="rounded-full bg-shell-3 px-1.5 py-0.5 text-[9px] font-semibold">{soon}</span>
        </button>
      </div>
    </Card>
  );
}

interface Props {
  vehicle: Vehicle;
  pinned: boolean;
  /** The vehicle panel is on screen, so the strip starts after it instead of underneath. */
  panelOpen: boolean;
  onTogglePin: () => void;
  onCollapse: () => void;
  /** Centre the map on this vehicle (the eye beside the address). */
  onLocate: () => void;
}

/**
 * The cards under the map for the selected vehicle, as on the platform AWCIT compares with:
 * one strip of cards that scrolls sideways, with a pin that widens it to the whole page
 * and a chevron that folds it away. Values that nothing stores yet show a dash, never a guess.
 */
export function ObjectWidgets({ vehicle, pinned, panelOpen, onTogglePin, onCollapse, onLocate }: Props) {
  const t = useT();
  const stats = useDayStats(vehicle.id);
  const stopped = vehicle.status !== 'moving' && stats?.stoppedSince
    ? Math.max(0, Date.now() - new Date(stats.stoppedSince).getTime())
    : null;
  const stopText = stopped === null ? '—' : t.widgets.duration(Math.floor(stopped / 3_600_000), Math.round((stopped % 3_600_000) / 60_000));

  const dash = '—';
  const powerText = vehicle.power?.source === 'vehicle' ? t.vehicle.powerVehicle
    : vehicle.power?.source === 'battery' ? t.vehicle.powerInternal : dash;
  return (
    <div className={`absolute bottom-3 z-[1001] flex items-stretch gap-2 ${pinned || !panelOpen ? 'start-3 end-3' : 'start-3 end-3 md:start-[22.5rem]'}`}>
      <div className="flex min-w-0 flex-1 gap-3 overflow-x-auto pb-0.5">
        <Card icon={<CarIcon className="size-4" />} title={vehicle.name} dot={STATUS_COLOR[vehicle.status]} className="w-[17rem]">
          <Line label={t.widgets.state} value={t.status[vehicle.status]} />
          <Line label={t.vehicle.address} value={vehicle.address ?? dash}
            action={
              <button type="button" onClick={onLocate} title={t.widgets.showOnMap} aria-label={t.widgets.showOnMap}
                className="grid size-6 shrink-0 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-brand">
                <EyeIcon className="size-3.5" />
              </button>
            } />
          <Line label={t.vehicle.lastUpdate} value={timeAgo(vehicle.lastPositionAt, t)} />
          <Line label={t.widgets.stopDuration} value={stopText} />
          <Line label={t.widgets.driver} value={dash} />
        </Card>

        <Card icon={<GaugeIcon className="size-4" />} title={t.widgets.sensors} className="w-[20rem]">
          <div className="grid grid-cols-2 gap-x-3">
            <Line label={t.vehicle.speed} value={`${Math.round(vehicle.speedKmh ?? 0)} ${t.vehicle.kmh}`} />
            <Line label={t.vehicle.distanceToday} value={stats ? `${km(stats.distanceM)} ${t.trips.km}` : dash} />
            <Line label={t.widgets.engineState} value={vehicle.ignition === null ? dash : vehicle.ignition ? t.vehicle.on : t.vehicle.off} />
            <Line label={t.widgets.engineHours} value={dash} />
            <Line label={t.widgets.weight} value={dash} />
            <Line label={t.widgets.satellites} value={dash} />
            <Line label={t.widgets.odometer} value={dash} />
            <Line label={t.vehicle.limit} value={`${vehicle.speedLimitKmh} ${t.vehicle.kmh}`} />
            <Line label={t.vehicle.battery} value={vehicle.batteryPct === null ? dash : `${vehicle.batteryPct}%`} />
            <Line label={t.vehicle.power} value={powerText} />
          </div>
        </Card>

        <SoonCard icon={<WrenchIcon className="size-4" />} title={t.widgets.maintenance}
          empty={t.widgets.emptyMaintenance} action={t.widgets.addService} soon={t.nav.soon} />
        <SoonCard icon={<CameraIcon className="size-4" />} title={t.widgets.cameras}
          empty={t.widgets.emptyCameras} action={t.widgets.addCamera} soon={t.nav.soon} />
      </div>

      {/* The strip's own controls, on its inline-end edge: fold it away, or pin it to the page width. */}
      <div className="flex w-9 shrink-0 flex-col items-center gap-1.5 rounded-xl bg-shell py-2 shadow-2xl ring-1 ring-line">
        <button type="button" onClick={onCollapse} title={t.widgets.collapse} aria-label={t.widgets.collapse}
          className="grid size-7 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className="size-4 rotate-90" />
        </button>
        <button type="button" onClick={onTogglePin} aria-pressed={pinned} title={pinned ? t.widgets.unpin : t.widgets.pin}
          aria-label={pinned ? t.widgets.unpin : t.widgets.pin}
          className={`grid size-7 place-items-center rounded-lg transition ${pinned ? 'bg-brand-soft text-brand-ink' : 'text-ink-dim hover:bg-shell-2 hover:text-ink'}`}>
          <PinIcon className="size-4" />
        </button>
      </div>
    </div>
  );
}
