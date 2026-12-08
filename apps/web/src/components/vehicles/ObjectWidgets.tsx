'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { dayRange, km } from '@/lib/trip-format';
import { Trip, Vehicle } from '@/lib/types';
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

/** One label/value row inside a column. Values wrap instead of being cut off. */
function Line({ label, value, action }: { label: string; value: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-2 border-b border-line/60 py-1 text-[11.5px] last:border-0">
      <span className="shrink-0 pt-px text-ink-dim">{label}</span>
      <span className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
        <span className="break-words text-end font-semibold text-ink">{value}</span>
        {action}
      </span>
    </div>
  );
}

/**
 * One column of the strip: a fixed header (icon, title, fold chevron) and a body that
 * scrolls on its own. Folding a column leaves its icon and chevron on the edge.
 */
function Column({ icon, title, collapsed, onToggle, children }: {
  icon: React.ReactNode; title: string; collapsed: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  if (collapsed) {
    return (
      <div className="flex w-11 flex-none flex-col items-center gap-2 border-s border-line py-3">
        <span className="text-brand" title={title}>{icon}</span>
        <button type="button" onClick={onToggle} title={title} aria-label={title} aria-expanded={false}
          className="grid size-6 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className="size-3.5 rotate-90" />
        </button>
      </div>
    );
  }
  return (
    <section className="flex min-w-0 flex-1 flex-col border-s border-line first:border-s-0 max-md:w-full max-md:flex-none max-md:snap-start">
      <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-2.5">
        <span className="shrink-0 text-brand">{icon}</span>
        <h3 className="min-w-0 flex-1 truncate text-[12px] font-bold leading-tight text-ink md:text-[13px]">{title}</h3>
        <button type="button" onClick={onToggle} title={title} aria-label={title} aria-expanded
          className="grid size-6 shrink-0 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className="size-3.5 -rotate-90" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-0.5">{children}</div>
    </section>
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
 * The columns under the map for the selected vehicle, as on the platform AWCIT compares with:
 * one continuous surface split into equal columns by hairlines, each with its own header and
 * its own scroll, an edge rail that folds the strip away or pins it to the page width.
 * Values that nothing stores yet show a dash, never a guess.
 */
export function ObjectWidgets({ vehicle, pinned, panelOpen, onTogglePin, onCollapse, onLocate }: Props) {
  const t = useT();
  const stats = useDayStats(vehicle.id);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const fold = (key: string) => () => setFolded((s) => ({ ...s, [key]: !s[key] }));
  const isFolded = (key: string) => folded[key] === true;

  const stopped = vehicle.status !== 'moving' && stats?.stoppedSince
    ? Math.max(0, Date.now() - new Date(stats.stoppedSince).getTime())
    : null;
  const stopText = stopped === null ? '—' : t.widgets.duration(Math.floor(stopped / 3_600_000), Math.round((stopped % 3_600_000) / 60_000));

  const dash = '—';
  const powerText = vehicle.power?.source === 'vehicle' ? t.vehicle.powerVehicle
    : vehicle.power?.source === 'battery' ? t.vehicle.powerInternal : dash;
  const soon = t.nav.soon;

  return (
    // The vehicle panel sits on the left of the map in both directions, so the cards step past it from the left.
    <div className={`absolute bottom-3 z-[1001] flex ${pinned || !panelOpen ? 'inset-x-3' : 'inset-x-3 md:left-[22rem]'}`}>
      {/* One surface: the columns and the rail share it, hairlines only. */}
      <div className="flex h-[13rem] w-full min-w-0 overflow-hidden rounded-2xl bg-shell shadow-2xl ring-1 ring-line md:h-[12rem]">
        <div className="flex min-w-0 flex-1 max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:overflow-y-hidden">
          <Column icon={<CarIcon className="size-4" />} title={vehicle.name} collapsed={isFolded('car')} onToggle={fold('car')}>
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
          </Column>

          <Column icon={<GaugeIcon className="size-4" />} title={t.widgets.sensors} collapsed={isFolded('sensors')} onToggle={fold('sensors')}>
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
          </Column>

          <Column icon={<WrenchIcon className="size-4" />} title={t.widgets.maintenance} collapsed={isFolded('maintenance')} onToggle={fold('maintenance')}>
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <p className="text-[11.5px] text-ink-dim">{t.widgets.emptyMaintenance}</p>
              <button type="button" disabled
                className="flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[11.5px] font-semibold text-ink-dim">
                <span className="text-sm leading-none">+</span>{t.widgets.addService}
                <span className="rounded-full bg-shell-3 px-1.5 py-0.5 text-[9px] font-semibold">{soon}</span>
              </button>
            </div>
          </Column>

          <Column icon={<CameraIcon className="size-4" />} title={t.widgets.cameras} collapsed={isFolded('cameras')} onToggle={fold('cameras')}>
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <p className="text-[11.5px] text-ink-dim">{t.widgets.emptyCameras}</p>
              <button type="button" disabled
                className="flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[11.5px] font-semibold text-ink-dim">
                <span className="text-sm leading-none">+</span>{t.widgets.addCamera}
                <span className="rounded-full bg-shell-3 px-1.5 py-0.5 text-[9px] font-semibold">{soon}</span>
              </button>
            </div>
          </Column>
        </div>

        {/* The strip's own controls on its inline-end edge: fold it away, or pin it to the page width. */}
        <div className="hidden w-9 flex-none flex-col items-center gap-1 border-s border-line py-1.5 md:flex">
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

        {/* Phones: the strip's buttons float above it, so they never take width from a card. */}
        <div className="absolute bottom-full end-0 mb-1.5 flex gap-1 rounded-xl bg-shell p-1 shadow-xl ring-1 ring-line md:hidden">
          <button type="button" onClick={onCollapse} title={t.widgets.collapse} aria-label={t.widgets.collapse}
            className="grid size-8 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-2 hover:text-ink">
            <ChevronIcon className="size-4 rotate-90" />
          </button>
          <button type="button" onClick={onTogglePin} aria-pressed={pinned} title={pinned ? t.widgets.unpin : t.widgets.pin}
            aria-label={pinned ? t.widgets.unpin : t.widgets.pin}
            className={`grid size-8 place-items-center rounded-lg transition ${pinned ? 'bg-brand-soft text-brand-ink' : 'text-ink-dim hover:bg-shell-2 hover:text-ink'}`}>
            <PinIcon className="size-4" />
          </button>
        </div>
    </div>
  );
}
