'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { dayRange, km } from '@/lib/trip-format';
import { Trip, Vehicle } from '@/lib/types';
import { BellIcon, CameraIcon, CarIcon, ChevronIcon, ClockIcon, DeviceIcon, DriversIcon, EyeIcon, GaugeIcon, InfoIcon, LayersIcon, PinIcon, RefreshIcon, RoadIcon, RouteIcon, WrenchIcon } from '../ui/icons';

/** Today's trips for one vehicle, from the endpoint the trips screen already uses. */
interface DayStats { distanceM: number; stoppedSince: string | null }

/**
 * One in-flight/answered request per vehicle, kept for the page's lifetime: React's dev double-mount
 * would otherwise ask twice, and reopening the same card should not ask again.
 */
const stoppedSinceCache = new Map<string, Promise<string | null>>();
function fetchStoppedSince(vehicleId: string): Promise<string | null> {
  const hit = stoppedSinceCache.get(vehicleId);
  if (hit) return hit;
  const p = api<Vehicle>(`/vehicles/${vehicleId}`)
    .then((full) => full.stoppedSince ?? null)
    .catch(() => null);
  stoppedSinceCache.set(vehicleId, p);
  return p;
}

function useDayStats(vehicleId: string): DayStats | null {
  const [stats, setStats] = useState<DayStats | null>(null);
  useEffect(() => {
    let alive = true;
    setStats(null);
    const { from, to } = dayRange(new Date().toLocaleDateString('sv-SE'));
    api<Trip[]>(`/vehicles/${vehicleId}/trips?from=${from}&to=${to}`)
      .then((trips) => {
        if (!alive) return;
        setStats({ distanceM: trips.reduce((sum, t) => sum + t.distanceM, 0), stoppedSince: null });
      })
      .catch(() => { if (alive) setStats(null); });
    return () => { alive = false; };
  }, [vehicleId]);
  return stats;
}

/** One label/value row inside a column. Values wrap instead of being cut off. */
function Line({ label, value, icon, action }: { label: string; value: React.ReactNode; icon?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-2 border-b border-line/60 py-1 text-[11.5px] last:border-0">
      <span className="flex min-w-0 items-center gap-1.5 pt-px text-ink-dim">
        {icon ? <span className="shrink-0 text-ink-dim/80">{icon}</span> : null}
        <span className="shrink-0">{label}</span>
      </span>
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
function Column({ icon, title, collapsed, onToggle, children, width, actions }: {
  icon: React.ReactNode; title: string; collapsed: boolean; onToggle: () => void; children: React.ReactNode;
  /** Buttons the card carries beside its title, in the reference's own header. */
  actions?: React.ReactNode;
  /** The platform's width for this card, on a screen wide enough to hold it. */
  width?: string;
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
    <section className={`flex h-[184px] min-w-0 flex-col border-s border-[#EEF1F4] bg-transparent first:border-s-0 max-md:w-[280px] max-md:flex-none max-md:snap-start ${width ? width : 'md:flex-1'}`}>
      <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-[#EEF1F4] px-2.5">
        <span className="shrink-0 text-brand">{icon}</span>
        <h3 className="min-w-0 flex-1 truncate text-[12px] font-bold leading-tight text-ink md:text-[13px]">{title}</h3>
        {actions}
        <button type="button" onClick={onToggle} title={title} aria-label={title} aria-expanded
          className="grid size-6 shrink-0 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className="size-3.5 -rotate-90" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-hidden px-2.5 py-0.5">{children}</div>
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
  // Where the strip must stop: the sidebar's own inner edge, measured from the element rather than
  // read off a custom property, so a folded rail, a narrow window or a different theme all agree.
  // The cards run under nothing - not the nav, not the list panel that sits above them.
  const [startInset, setStartInset] = useState<number | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const stats = useDayStats(vehicle.id);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const fold = (key: string) => () => setFolded((s) => ({ ...s, [key]: !s[key] }));
  const isFolded = (key: string) => folded[key] === true;

  // Stopped since the vehicle's own last movement, from the api: not from today's trips, so a car
  // stopped before midnight keeps counting after it.
  // The card asks for its own vehicle once, when it opens: the duration is a per-vehicle position
  // lookup, so it is not carried by the list that every other card would pay for.
  const [stoppedSinceIso, setStoppedSinceIso] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setStoppedSinceIso(null);
    fetchStoppedSince(vehicle.id).then((iso) => { if (alive) setStoppedSinceIso(iso); });
    return () => { alive = false; };
  }, [vehicle.id]);
  const stoppedSinceMs = vehicle.status !== 'moving' && stoppedSinceIso
    ? new Date(stoppedSinceIso).getTime()
    : null;
  // A live counter: while the card is open it ticks once a second from the api's stoppedSince, so
  // the number moves in front of the operator without asking the server again.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (stoppedSinceMs === null) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [stoppedSinceMs]);
  const stopped = stoppedSinceMs === null ? null : Math.max(0, Date.now() - stoppedSinceMs);
  const stopText = stopped === null ? '—'
    : t.widgets.duration(Math.floor(stopped / 3_600_000), Math.floor((stopped % 3_600_000) / 60_000), Math.floor((stopped % 60_000) / 1000));

  const dash = '—';
  // The io values the card reads, straight from the vehicle's last attribute map. A value that was
  // never reported stays a dash: the card never turns a missing number into a zero.
  const io = vehicle.io ?? {};
  const ioNum = (key: string): number | null => (typeof io[key] === 'number' ? (io[key] as number) : null);
  const milliVolts = (mv: number | null) => (mv === null ? null : (mv / 1000).toFixed(1));
  const power = vehicle.power;
  const externalVolts = power?.externalVoltageV != null ? `${power.externalVoltageV.toFixed(1)} ${t.vehicle.volt}` : null;
  const trackerVolts = milliVolts(ioNum('io_67'));
  const trackerLevel = ioNum('io_113');
  const powerText = power?.source === 'vehicle'
    ? (externalVolts ? `${t.vehicle.powerVehicle} · ${externalVolts}` : t.vehicle.powerVehicle)
    : power?.source === 'battery'
      ? `${t.vehicle.powerInternal}${trackerVolts ? ` · ${trackerVolts} ${t.vehicle.volt}` : trackerLevel !== null ? ` · ${trackerLevel}%` : ''}`
      : dash;
  // The tracker's own battery, and only while the tracker is running on it: io_113 is the tracker's
  // level, not the car's, so a 0 there says nothing about the vehicle's battery.
  const batteryText = power?.source !== 'battery' ? dash
    : trackerLevel !== null ? `${trackerLevel}%`
      : trackerVolts ? `${trackerVolts} ${t.vehicle.volt}` : dash;
  const odometerM = ioNum('io_16') ?? ioNum('io_199');
  const odometerText = odometerM === null ? dash : `${(odometerM / 1000).toFixed(1)} ${t.trips.km}`;
  const soon = t.nav.soon;

  useEffect(() => {
    const measure = () => {
      const nav = document.querySelector<HTMLElement>('[data-app-nav]');
      if (!nav) { setStartInset(null); return; }
      const box = nav.getBoundingClientRect();
      if (!box.width) { setStartInset(null); return; }
      const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
      // Measured against the strip's own containing block, so the inset lands on the nav's edge
      // whatever the map's own box turns out to be.
      const host = (stripRef.current?.offsetParent as HTMLElement | null)?.getBoundingClientRect();
      const edge = host
        ? (rtl ? host.right - box.left : box.right - host.left)
        : (rtl ? window.innerWidth - box.left : box.right);
      setStartInset(Math.round(edge + 12));
    };
    measure();
    const nav = document.querySelector<HTMLElement>('[data-app-nav]');
    const observer = nav ? new ResizeObserver(measure) : null;
    if (nav && observer) observer.observe(nav);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  return (
    <div ref={stripRef} data-vehicle-card={vehicle.id} data-vehicle-strip
      style={startInset === null ? undefined : { insetInlineStart: startInset }}
      className="absolute bottom-3 end-3 start-3 z-[1001] flex">
      {/* The reference's own strip: separate cards, 184 tall, 8 apart, each with its own hairline
          border, starting at the vehicle panel's edge. They shrink together instead of running past
          the page, so no card is ever cut and none is left as a thin empty column. */}
      {/* The strip is one white sheet, as the reference draws it: a single rounded frame holding the
          four cards, with a hairline between them instead of four separate frames. */}
      <div className="flex w-full min-w-0 items-stretch gap-0 overflow-x-auto overflow-y-hidden rounded-[12px] border border-[#DDE3E8] bg-shell max-md:snap-x max-md:snap-mandatory">
        <Column icon={<CarIcon className="size-4" />} title={vehicle.name} collapsed={isFolded('car')} onToggle={fold('car')} width="md:basis-[280px] md:grow md:shrink"
          actions={
            <>
              <button type="button" onClick={onTogglePin} aria-pressed={pinned} title={pinned ? t.widgets.unpin : t.widgets.pin}
                aria-label={pinned ? t.widgets.unpin : t.widgets.pin}
                className={`grid size-6 shrink-0 place-items-center rounded-md transition ${pinned ? 'bg-brand-soft text-brand-ink' : 'text-ink-dim hover:bg-shell-2 hover:text-ink'}`}>
                <PinIcon className="size-3.5" />
              </button>
              <button type="button" onClick={onCollapse} title={t.widgets.collapse} aria-label={t.widgets.collapse}
                className="grid size-6 shrink-0 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-ink">
                <ChevronIcon className="size-3.5 rotate-90" />
              </button>
            </>
          }>
          <Line icon={<InfoIcon className="size-3.5" />} label={t.widgets.state} value={t.status[vehicle.status]} />
          <Line icon={<PinIcon className="size-3.5" />} label={t.vehicle.address} value={vehicle.address ?? dash}
            action={
              <button type="button" onClick={onLocate} title={t.widgets.showOnMap} aria-label={t.widgets.showOnMap}
                className="grid size-6 shrink-0 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-brand">
                <EyeIcon className="size-3.5" />
              </button>
            } />
          <Line icon={<ClockIcon className="size-3.5" />} label={t.vehicle.lastUpdate} value={timeAgo(vehicle.lastPositionAt, t)} />
          <Line icon={<ClockIcon className="size-3.5" />} label={t.widgets.stopDuration} value={stopText} />
          <Line icon={<DriversIcon className="size-3.5" />} label={t.widgets.driver} value={dash} />
        </Column>

        <Column icon={<GaugeIcon className="size-4" />} title={t.widgets.sensors} collapsed={isFolded('sensors')} onToggle={fold('sensors')} width="md:basis-[395px] md:grow md:shrink">
          {/* Two columns of icon-led rows, as the reference lays this card out. */}
          <div className="grid grid-cols-2 content-start gap-x-4">
            <Line icon={<GaugeIcon className="size-3.5" />} label={t.vehicle.speed} value={`${Math.round(vehicle.speedKmh ?? 0)} ${t.vehicle.kmh}`} />
            <Line icon={<LayersIcon className="size-3.5" />} label={t.widgets.weight} value={dash} />
            <Line icon={<RouteIcon className="size-3.5" />} label={t.vehicle.distanceToday} value={stats ? `${km(stats.distanceM)} ${t.trips.km}` : dash} />
            <Line icon={<DeviceIcon className="size-3.5" />} label={t.vehicle.battery} value={batteryText} />
            <Line icon={<WrenchIcon className="size-3.5" />} label={t.widgets.engineState} value={vehicle.ignition === null ? dash : vehicle.ignition ? t.vehicle.on : t.vehicle.off} />
            <Line icon={<RoadIcon className="size-3.5" />} label={t.widgets.odometer} value={odometerText} />
            <Line icon={<ClockIcon className="size-3.5" />} label={t.widgets.engineHours} value={dash} />
            <Line icon={<BellIcon className="size-3.5" />} label={t.vehicle.limit} value={`${vehicle.speedLimitKmh} ${t.vehicle.kmh}`} />
            <Line icon={<RefreshIcon className="size-3.5" />} label={t.vehicle.power} value={powerText} />
          </div>
        </Column>

        <Column icon={<WrenchIcon className="size-4" />} title={t.widgets.maintenance} collapsed={isFolded('maintenance')} onToggle={fold('maintenance')} width="md:basis-[280px] md:grow md:shrink">
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-[11.5px] text-ink-dim">{t.widgets.emptyMaintenance}</p>
            <button type="button" disabled
              className="flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[11.5px] font-semibold text-ink-dim">
              <span className="text-sm leading-none">+</span>{t.widgets.addService}
              <span className="rounded-full bg-shell-3 px-1.5 py-0.5 text-[9px] font-semibold">{soon}</span>
            </button>
          </div>
        </Column>

        {/* The reference's fourth card: cameras, with its own empty line until a camera is linked. */}
        <Column icon={<CameraIcon className="size-4" />} title={t.widgets.cameras} collapsed={isFolded('cameras')} onToggle={fold('cameras')} width="md:basis-[280px] md:grow md:shrink">
          <div className="flex h-full items-center justify-center">
            <p className="text-[11.5px] text-ink-dim">{t.widgets.emptyCameras}</p>
          </div>
        </Column>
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
