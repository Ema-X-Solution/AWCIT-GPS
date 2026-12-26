'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { zoneDayKey } from '@/lib/time-zone';
import { dayRange, km } from '@/lib/trip-format';
import { Alert, Trip, Vehicle } from '@/lib/types';
import { DEFAULT_WIDGETS } from './WidgetsDialog';
import { BellIcon, CameraIcon, CarIcon, ChevronIcon, ClockIcon, DeviceIcon, DriversIcon, EyeIcon, GaugeIcon, GearIcon, InfoIcon, LayersIcon, PinIcon, RefreshIcon, RoadIcon, RouteIcon, WrenchIcon } from '../ui/icons';
import { StatusDot } from '../ui/StatusBadge';

/** Today's trips for one vehicle, from the endpoint the trips screen already uses. */
interface DayStats { distanceM: number; stoppedSince: string | null; movingMs: number; maxSpeedKmh: number; trips: number }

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
    const { from, to } = dayRange(zoneDayKey(new Date()));
    api<Trip[]>(`/vehicles/${vehicleId}/trips?from=${from}&to=${to}`)
      .then((trips) => {
        if (!alive) return;
        const movingMs = trips.reduce((sum, t) => {
          const end = t.lastMovingAt ?? t.endedAt ?? t.startedAt;
          return sum + Math.max(0, new Date(end).getTime() - new Date(t.startedAt).getTime());
        }, 0);
        setStats({
          distanceM: trips.reduce((sum, t) => sum + t.distanceM, 0),
          stoppedSince: null,
          movingMs,
          maxSpeedKmh: trips.reduce((m, t) => Math.max(m, t.maxSpeedKmh ?? 0), 0),
          trips: trips.length,
        });
      })
      .catch(() => { if (alive) setStats(null); });
    return () => { alive = false; };
  }, [vehicleId]);
  return stats;
}

/** The vehicle's own alerts, newest first, for the recent-events card. */
function useVehicleAlerts(vehicleId: string): Alert[] | null {
  const [alerts, setAlerts] = useState<Alert[] | null>(null);
  useEffect(() => {
    let alive = true;
    api<Alert[]>(`/alerts?vehicleId=${vehicleId}`)
      .then((a) => { if (alive) setAlerts(a); })
      .catch(() => { if (alive) setAlerts([]); });
    return () => { alive = false; };
  }, [vehicleId]);
  return alerts;
}

/**
 * One label/value row inside a column. A long value takes the whole width of the card instead of
 * sharing it with a neighbour, so a wrapped value never lands on the row beside it.
 */
export function Line({ label, value, icon, action, wide, nowrap }: { label: string; value: React.ReactNode; icon?: React.ReactNode; action?: React.ReactNode; wide?: boolean; nowrap?: boolean }) {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-x-1.5 gap-y-0.5 border-b border-line/60 py-1 text-[11px] last:border-0 ${wide ? 'col-span-2' : ''}`}>
      <span className="flex min-w-0 items-center gap-1 pt-px text-ink-dim">
        {icon ? <span className="shrink-0 text-ink-dim/80">{icon}</span> : null}
        <span className="shrink-0 whitespace-nowrap">{label}</span>
      </span>
      {/* A narrow card puts the value on its own line rather than splitting it: the row wraps and the
          value keeps the whole of itself, still against the inline-end edge. */}
      <span className={`flex min-w-0 flex-wrap items-center justify-end gap-1 ${nowrap ? 'ms-auto shrink-0' : ''}`}>
        {/* A figure and its unit are one line: «100 كم/س» never splits into «100» and «كم/س». A long
            address still wraps, which is what break-words is for. */}
        <span className={`text-end font-semibold text-[color:var(--strip-ink)] ${nowrap ? 'whitespace-nowrap' : 'break-words'}`}>{value}</span>
        {action}
      </span>
    </div>
  );
}

/**
 * One card of the strip: a fixed header (icon, title) and a body that scrolls on its own.
 * Each card is its own bordered box, spaced from the next, so the strip reads as separate
 * widgets rather than one sheet split by hairlines; the strip itself has a single fold control.
 */
export function Column({ icon, title, children, width, actions, order, stack }: {
  icon: React.ReactNode; title: string; children: React.ReactNode;
  /** Below the md breakpoint the card takes the full width instead of a fixed 280 and a snap point:
   *  the share page stacks its two cards, one under the other, on a phone. */
  stack?: boolean;
  /** Buttons the card carries beside its title, in the reference's own header. */
  actions?: React.ReactNode;
  /** The platform's width for this card, on a screen wide enough to hold it. */
  width?: string;
  /** Where the widget dialog's own order puts this card; the strip follows it without moving the DOM. */
  order?: number;
}) {
  return (
    <section style={order === undefined ? undefined : { order }} className={`flex min-h-[184px] max-h-[360px] min-w-0 flex-col rounded-[12px] border border-[#DDE3E8] ${stack ? 'max-md:w-full' : 'max-md:w-[280px] max-md:flex-none max-md:snap-start'} ${width ? width : 'md:flex-1'}`}>
      <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-[#DDE3E8] px-2.5">
        <span className="shrink-0 text-brand">{icon}</span>
        <h3 className="min-w-0 flex-1 truncate text-[12px] font-bold leading-tight text-[color:var(--strip-ink)] md:text-[13px]">{title}</h3>
        {actions}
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
  /** The widget apps dialog: the gear in the strip's column opens it. */
  onOpenWidgets: () => void;
  /** The operator's widget choices: the default four, or the ones he ticked himself. */
  isDefault: boolean;
  picked: string[];
}

/**
 * The columns under the map for the selected vehicle, as on the platform AWCIT compares with:
 * one continuous surface split into equal columns by hairlines, each with its own header and
 * its own scroll, an edge rail that folds the strip away or pins it to the page width.
 * Values that nothing stores yet show a dash, never a guess.
 */
export function ObjectWidgets({ vehicle, pinned, panelOpen, onTogglePin, onCollapse, onLocate, onOpenWidgets, isDefault, picked }: Props) {
  const t = useT();
  // Where the strip must stop: the sidebar's own inner edge, measured from the element rather than
  // read off a custom property, so a folded rail, a narrow window or a different theme all agree.
  // The cards run under nothing - not the nav, not the list panel that sits above them.
  const [startInset, setStartInset] = useState<number | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const stats = useDayStats(vehicle.id);
  const alerts = useVehicleAlerts(vehicle.id);
  /** A duration in the platform's own words: hours, minutes, seconds. */
  const durationParts = (ms: number): [number, number, number] => {
    const total = Math.max(0, Math.round(ms / 1000));
    return [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  };
  /** Average speed over the day's moving time, from the same figures the card shows. */
  const avgSpeedText = (() => {
    if (!stats || stats.movingMs <= 0) return '—';
    return `${Math.round((stats.distanceM / 1000) / (stats.movingMs / 3_600_000))} ${t.vehicle.kmh}`;
  })();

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

  /** The dialog's grid order, the same one the strip draws in: the default four, or his own picks. */
  /** Past four cards the strip scrolls instead of squeezing them, as the reference does. */
  const many = (isDefault ? DEFAULT_WIDGETS : picked).length > 4;
  const width = (basis: string) => (many ? `${basis} md:shrink-0` : `${basis} md:grow md:shrink`);
  /** افتراضي draws the reference's four and ignores the ticks; off, the ticks decide. */
  const show = (key: string) => (isDefault ? DEFAULT_WIDGETS.includes(key as never) : picked.includes(key));
  const orderOf = (key: string) => {
    const list: string[] = isDefault ? DEFAULT_WIDGETS : picked;
    const i = list.indexOf(key);
    return i < 0 ? 99 : i;
  };

  return (
    <div ref={stripRef} data-vehicle-card={vehicle.id} data-vehicle-strip
      style={startInset === null ? undefined : { insetInlineStart: startInset }}
      className="absolute bottom-3 end-3 start-3 z-[1001] flex rounded-[16px] bg-shell p-2 shadow-[0_5px_15px_rgba(0,0,0,0.08),0_15px_35px_rgba(60,66,87,0.2)]">
      {/* The reference's own strip: one white sheet with its shadow, and the boxes sitting on it 8
          apart, each with its own border and nothing filled, so the gaps read white instead of the
          map. They shrink together instead of running past the page, so no box is ever cut and none
          is left as a thin empty column. One control folds the whole strip, at its far left. */}
      <div className="relative flex w-full min-w-0">
        {/* The strip's own column at its far left, as the reference lays it out: the fold arrow at
            the top, and at the bottom the pin and, under it, the gear that opens the widget apps. */}
        <div className="absolute bottom-0 left-0 top-0 z-10 flex w-9 flex-col items-center justify-between py-1">
          <button type="button" onClick={onCollapse} title={t.widgets.collapse} aria-label={t.widgets.collapse}
            className="grid size-8 place-items-center rounded-[8px] border border-[#DDE3E8] bg-shell text-ink-dim shadow-sm transition hover:bg-shell-2 hover:text-ink">
            <ChevronIcon className="size-4 rotate-90" />
          </button>
          <div className="flex flex-col items-center gap-1">
            <button type="button" onClick={onTogglePin} aria-pressed={pinned} title={pinned ? t.widgets.unpin : t.widgets.pin}
              aria-label={pinned ? t.widgets.unpin : t.widgets.pin}
              className={`grid size-8 place-items-center rounded-[8px] border border-[#DDE3E8] shadow-sm transition ${pinned ? 'bg-brand-soft text-brand-ink' : 'bg-shell text-ink-dim hover:bg-shell-2 hover:text-ink'}`}>
              <PinIcon className="size-4" />
            </button>
            <button type="button" onClick={onOpenWidgets} title={t.widgets.apps} aria-label={t.widgets.apps}
              className="grid size-8 place-items-center rounded-[8px] border border-[#DDE3E8] bg-shell text-ink-dim shadow-sm transition hover:bg-shell-2 hover:text-ink">
              <GearIcon className="size-4" />
            </button>
          </div>
        </div>
        <div className="flex w-full min-w-0 items-stretch gap-2 overflow-x-auto pl-11 max-md:snap-x max-md:snap-mandatory">
        <Column icon={<CarIcon className="size-4" />} title={vehicle.name} width={width("md:basis-[280px]")} order={orderOf('vehicle')}>
          <Line icon={<InfoIcon className="size-3.5" />} label={t.widgets.state} value={<StatusDot status={vehicle.status} withLabel />} />
          <Line icon={<PinIcon className="size-3.5" />} label={t.vehicle.address} value={vehicle.address ?? dash}
            action={
              <button type="button" onClick={onLocate} title={t.widgets.showOnMap} aria-label={t.widgets.showOnMap}
                className="grid size-6 shrink-0 place-items-center rounded-md text-ink-dim transition hover:bg-shell-2 hover:text-brand">
                <EyeIcon className="size-3.5" />
              </button>
            } />
          <Line icon={<ClockIcon className="size-3.5" />} label={t.vehicle.lastUpdate} value={timeAgo(vehicle.lastPositionAt, t)} />
          <Line icon={<ClockIcon className="size-3.5" />} label={t.widgets.stopDuration} value={stopText} />
          <Line icon={<DriversIcon className="size-3.5" />} label={t.widgets.driver} value={vehicle.driver?.name ?? dash} />
        </Column>

        {show('sensors') && <Column icon={<GaugeIcon className="size-4" />} title={t.widgets.sensors} width={width("md:basis-[395px]")} order={orderOf('sensors')}>
          {/* Two columns of icon-led rows, as the reference lays this card out. */}
          <div className="grid grid-cols-1 content-start gap-x-4 md:grid-cols-2">
            <Line nowrap icon={<GaugeIcon className="size-3.5" />} label={t.vehicle.speed} value={`${Math.round(vehicle.speedKmh ?? 0)} ${t.vehicle.kmh}`} />
            <Line nowrap icon={<LayersIcon className="size-3.5" />} label={t.widgets.weight} value={dash} />
            <Line nowrap icon={<RouteIcon className="size-3.5" />} label={t.vehicle.distanceToday} value={stats ? `${km(stats.distanceM)} ${t.trips.km}` : dash} />
            <Line nowrap icon={<DeviceIcon className="size-3.5" />} label={t.vehicle.battery} value={batteryText} />
            <Line nowrap icon={<WrenchIcon className="size-3.5" />} label={t.widgets.engineState} value={vehicle.ignition === null ? dash : vehicle.ignition ? t.vehicle.on : t.vehicle.off} />
            <Line nowrap icon={<RoadIcon className="size-3.5" />} label={t.widgets.odometer} value={odometerText} />
            <Line nowrap icon={<ClockIcon className="size-3.5" />} label={t.widgets.engineHours} value={dash} />
            <Line nowrap icon={<BellIcon className="size-3.5" />} label={t.vehicle.limit} value={`${vehicle.speedLimitKmh} ${t.vehicle.kmh}`} />
            <Line wide icon={<RefreshIcon className="size-3.5" />} label={t.vehicle.power} value={powerText} />
          </div>
        </Column>}

        {show('maintenance') && <Column icon={<WrenchIcon className="size-4" />} title={t.widgets.maintenance} width={width("md:basis-[280px]")} order={orderOf('maintenance')}>
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-[11.5px] text-ink-dim">{t.widgets.emptyMaintenance}</p>
            <button type="button" disabled
              className="flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[11.5px] font-semibold text-ink-dim">
              <span className="text-sm leading-none">+</span>{t.widgets.addService}
              <span className="rounded-full bg-shell-3 px-1.5 py-0.5 text-[9px] font-semibold">{soon}</span>
            </button>
          </div>
        </Column>}

        {/* The reference's fourth card: cameras, with its own empty line until a camera is linked. */}
        {show('cameras') && <Column icon={<CameraIcon className="size-4" />} title={t.widgets.cameras} width={width("md:basis-[280px]")} order={orderOf('cameras')}>
          <div className="flex h-full items-center justify-center">
            <p className="text-[11.5px] text-ink-dim">{t.widgets.noData}</p>
          </div>
        </Column>}

        {/* The rest of the reference's cards. Each one is drawn whether or not we hold its data: the
            rows read a dash, or the reference's own empty line, never a guess. */}
        {show('streetview') && <Column icon={<LayersIcon className="size-4" />} title={t.widgets.streetview} width={width("md:basis-[280px]")} order={orderOf('streetview')}>
          <div className="flex h-full items-center justify-center">
            <p className="text-[11.5px] text-ink-dim">{t.widgets.noData}</p>
          </div>
        </Column>}

        {show('location') && <Column icon={<PinIcon className="size-4" />} title={t.widgets.location} width={width("md:basis-[518px]")} order={orderOf('location')}>
          <div className="grid grid-cols-2 content-start gap-x-4">
            <Line icon={<PinIcon className="size-3.5" />} label={t.widgets.city} value={dash} />
            <Line icon={<RouteIcon className="size-3.5" />} label={t.widgets.road} value={dash} />
            <Line icon={<InfoIcon className="size-3.5" />} label={t.widgets.house} value={dash} />
            <Line icon={<InfoIcon className="size-3.5" />} label={t.widgets.postcode} value={dash} />
            <Line icon={<LayersIcon className="size-3.5" />} label={t.widgets.country} value={dash} />
            <Line icon={<LayersIcon className="size-3.5" />} label={t.widgets.governorate} value={dash} />
          </div>
          <Line icon={<PinIcon className="size-3.5" />} label={t.vehicle.address} value={vehicle.address ?? dash} />
        </Column>}

        {show('image') && <Column icon={<CameraIcon className="size-4" />} title={t.widgets.image} width={width("md:basis-[280px]")} order={orderOf('image')}>
          <div className="flex h-full items-center justify-center">
            <button type="button" disabled
              className="flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[11.5px] font-semibold text-ink-dim">
              <span className="text-sm leading-none">+</span>{t.widgets.upload}
            </button>
          </div>
        </Column>}

        {show('fuel') && <Column icon={<GaugeIcon className="size-4" />} title={t.widgets.fuel} width={width("md:basis-[280px]")} order={orderOf('fuel')}>
          <div className="flex h-full items-center justify-center text-center">
            <p className="text-[11.5px] text-ink-dim">{t.widgets.noFuelSensors}</p>
          </div>
        </Column>}

        {show('gprs') && <Column icon={<RefreshIcon className="size-4" />} title={t.widgets.gprs} width={width("md:basis-[280px]")} order={orderOf('gprs')}>
          <div className="flex h-full items-center justify-center">
            <p className="text-[11.5px] text-ink-dim">{t.widgets.noData}</p>
          </div>
        </Column>}

        {show('recentEvents') && <Column icon={<BellIcon className="size-4" />} title={t.widgets.recentEvents} width={width("md:basis-[280px]")} order={orderOf('recentEvents')}>
          {alerts && alerts.length > 0 ? (
            <ul className="flex flex-col">
              {alerts.slice(0, 6).map((a) => (
                <li key={a.id} className="flex items-center gap-2 border-b border-[#DDE3E8] py-1 text-[11.5px] last:border-b-0">
                  <BellIcon className="size-3.5 shrink-0 text-brand" />
                  <span className="min-w-0 flex-1 truncate text-[color:var(--strip-ink)]">{t.alerts.type[a.type]}</span>
                  <span className="shrink-0 text-[10px] text-ink-dim">{timeAgo(a.occurredAt, t)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex h-full items-center justify-center">
              <p className="text-[11.5px] text-ink-dim">{t.widgets.noData}</p>
            </div>
          )}
        </Column>}

        {show('driver') && <Column icon={<DriversIcon className="size-4" />} title={t.widgets.driver} width={width("md:basis-[280px]")} order={orderOf('driver')}>
          <Line icon={<DriversIcon className="size-3.5" />} label={t.widgets.driverName} value={vehicle.driver?.name ?? dash} />
          <Line icon={<InfoIcon className="size-3.5" />} label={t.widgets.rfid} value={vehicle.driver?.rfid ?? dash} />
          <Line icon={<DeviceIcon className="size-3.5" />} label={t.widgets.phone} value={vehicle.driver?.phone ?? vehicle.phone ?? dash} />
          <Line icon={<InfoIcon className="size-3.5" />} label={t.widgets.email} value={vehicle.driver?.email ?? dash} />
        </Column>}

        {show('dailyStats') && <Column icon={<ClockIcon className="size-4" />} title={t.widgets.dailyStats} width={width("md:basis-[280px]")} order={orderOf('dailyStats')}>
          <Line nowrap icon={<RouteIcon className="size-3.5" />} label={t.widgets.tripLength} value={stats ? `${km(stats.distanceM)} ${t.trips.km}` : dash} />
          <Line nowrap icon={<ClockIcon className="size-3.5" />} label={t.widgets.movingTime} value={stats ? t.widgets.duration(...durationParts(stats.movingMs)) : dash} />
          <Line nowrap icon={<ClockIcon className="size-3.5" />} label={t.widgets.stopDuration} value={stopText} />
          <Line nowrap icon={<GaugeIcon className="size-3.5" />} label={t.widgets.maxSpeed} value={stats && stats.maxSpeedKmh ? `${Math.round(stats.maxSpeedKmh)} ${t.vehicle.kmh}` : dash} />
          <Line nowrap icon={<GaugeIcon className="size-3.5" />} label={t.widgets.avgSpeed} value={avgSpeedText} />
          <Line icon={<RefreshIcon className="size-3.5" />} label={t.widgets.engineOn} value={dash} />
          <Line icon={<RefreshIcon className="size-3.5" />} label={t.widgets.engineIdle} value={dash} />
        </Column>}

        {show('dashCam') && <Column icon={<CameraIcon className="size-4" />} title={t.widgets.dashCam} width={width("md:basis-[316px]")} order={orderOf('dashCam')}>
          <div className="flex h-full items-center justify-center text-center">
            <p className="text-[11.5px] text-ink-dim">{t.widgets.noDashCamModel}</p>
          </div>
        </Column>}
        </div>
      </div>

    </div>
  );
}
