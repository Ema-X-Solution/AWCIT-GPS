'use client';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { zoneDayKey } from '@/lib/time-zone';
import { dayRange, durationMinutes, km, ReplaySpeed, replayStepMs } from '@/lib/trip-format';
import { TrackPoint, Trip, Vehicle } from '@/lib/types';
import { vehiclesOnce } from '@/lib/use-vehicles';
import { TripReplayControls } from './TripReplayControls';

const TripMap = dynamic(() => import('./TripMap'), { ssr: false });
const today = () => zoneDayKey(new Date()); // YYYY-MM-DD on the platform's calendar
/** The platform's three history templates, turned into the window the api takes. */
function templateRange(template: string | null): { from: string; to: string } | null {
  if (!template) return null;
  const now = new Date();
  const startOfToday = new Date(now); startOfToday.setHours(0, 0, 0, 0);
  if (template === 'hour') return { from: new Date(now.getTime() - 3_600_000).toISOString(), to: now.toISOString() };
  if (template === 'yesterday') {
    const from = new Date(startOfToday); from.setDate(from.getDate() - 1);
    const to = new Date(startOfToday.getTime() - 1000);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  if (template === 'today') return { from: startOfToday.toISOString(), to: now.toISOString() };
  return null;
}
/** The parameters the platform's history chart offers, in its own order. */
const METRICS = ['speed', 'altitude', 'engine', 'weight', 'count'] as const;
type Metric = (typeof METRICS)[number];
const dayOf = (isoTime: string) => zoneDayKey(new Date(isoTime));
const field = 'rounded-lg bg-shell px-3 py-2 text-sm text-ink ring-1 ring-line outline-none focus:ring-brand';

/** The line the platform draws under the history: the chosen parameter across the trip's points. */
function MetricChart({ points, metric, label, empty }: { points: TrackPoint[]; metric: Metric; label: string; empty: string }) {
  // Only the speed comes back from the api; the other parameters have no source yet.
  if (metric !== 'speed') return <p className="px-3 py-6 text-center text-[12px] text-ink-dim">{empty}</p>;
  const values = points.map((p) => p.speedKmh);
  const max = Math.max(1, ...values);
  const w = 1000, h = 110;
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)} ${(h - (v / max) * (h - 8) - 4).toFixed(1)}`).join(' ');
  return (
    <div className="px-3 py-2">
      <div className="flex items-center justify-between pb-1 text-[11px] text-ink-dim">
        <span>{label}</span><span className="tabular-nums">{max} {''}</span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-[110px] w-full">
        <path d={`${line} L${w} ${h} L0 ${h} Z`} fill="#0aa5ca22" />
        <path d={line} fill="none" stroke="#0aa5ca" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

export function TripsPage() {
  const t = useT();
  const params = useSearchParams();
  const wantedVehicle = params.get('device') ?? params.get('vehicle');
  const autoReplay = useRef(params.get('replay') === '1');
  // The vehicle row menu opens a window (last hour, today, yesterday); picking a date goes back to a whole day.
  const [range, setRange] = useState<{ from: string; to: string } | null>(() => {
    const from = params.get('from');
    const to = params.get('to');
    if (from && to) return { from, to };
    return templateRange(params.get('template'));
  });
  /** Which parameter the chart under the map draws; the platform opens it on the speed. */
  const [metric, setMetric] = useState<Metric>(() => {
    const wanted = params.get('tab');
    return (METRICS as readonly string[]).includes(wanted ?? '') ? (wanted as Metric) : 'speed';
  });
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [date, setDate] = useState(() => {
    const f = params.get('from') ?? templateRange(params.get('template'))?.from;
    return f ? dayOf(f) : today();
  });
  /** The window the platform's panel asks for: a date and the two ends of the day. */
  const [fromTime, setFromTime] = useState(() => (range ? range.from.slice(11, 16) : '00:00'));
  const [toTime, setToTime] = useState(() => (range ? range.to.slice(11, 16) : '23:59'));
  const [trips, setTrips] = useState<Trip[]>([]);
  const [selected, setSelected] = useState<Trip | null>(null);
  const [points, setPoints] = useState<TrackPoint[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);

  useEffect(() => {
    vehiclesOnce().then((v) => { setVehicles(v); setVehicleId(v.find((x) => x.id === wantedVehicle)?.id ?? v[0]?.id ?? ''); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!vehicleId) return;
    const { from, to } = range ?? dayRange(date);
    setSelected(null); setPoints([]);
    api<Trip[]>(`/vehicles/${vehicleId}/trips?from=${from}&to=${to}`).then((list) => {
      setTrips(list);
      // "Replay" from the vehicle card: open the most recent trip of the day and start playing.
      if (autoReplay.current && list.length > 0) {
        autoReplay.current = false;
        void open(list[list.length - 1]).then(() => setPlaying(true));
      }
    });
  }, [vehicleId, date, range]);

  async function open(trip: Trip) {
    setSelected(trip); setPlaying(false); setIndex(0);
    const end = trip.endedAt ?? trip.lastMovingAt ?? new Date().toISOString();
    setPoints(await api<TrackPoint[]>(`/vehicles/${trip.vehicleId}/positions?from=${trip.startedAt}&to=${end}`));
  }

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setIndex((i) => {
      if (i >= points.length - 1) { setPlaying(false); return i; }
      return i + 1;
    }), replayStepMs(speed));
    return () => clearInterval(timer);
  }, [playing, points.length, speed]);

  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="order-2 h-2/5 shrink-0 overflow-y-auto border-t border-line bg-shell md:order-1 md:h-full md:w-80 md:border-e md:border-t-0">
        <div className="space-y-2 border-b border-line p-3">
          <select className={`${field} w-full`} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} aria-label={t.trips.vehicle}>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          <input className={`${field} w-full`} type="date" value={date} max={today()}
            onChange={(e) => { setDate(e.target.value); setRange(null); }} aria-label={t.trips.date} />
          <div className="flex items-center gap-2">
            <input className={`${field} min-w-0 flex-1`} type="time" value={fromTime} onChange={(e) => setFromTime(e.target.value)} aria-label={t.trips.start} />
            <span className="text-[12px] text-ink-dim">—</span>
            <input className={`${field} min-w-0 flex-1`} type="time" value={toTime} onChange={(e) => setToTime(e.target.value)} aria-label={t.trips.end} />
          </div>
          <button type="button"
            onClick={() => setRange({ from: new Date(`${date}T${fromTime}:00`).toISOString(), to: new Date(`${date}T${toTime}:59`).toISOString() })}
            className="h-[34px] w-full rounded-lg bg-[#0aa5ca] text-[12px] font-semibold text-white transition hover:bg-[#0a94b8]">
            {t.trips.showLog}
          </button>
          {range && (
            <div className="flex items-center gap-1.5 rounded-lg bg-brand-soft px-2 py-1.5 text-[11px] font-semibold text-brand-ink">
              <span className="min-w-0 flex-1 truncate">
                {formatTime(range.from, t.dateLocale)} - {formatTime(range.to, t.dateLocale)}
              </span>
              <button type="button" onClick={() => setRange(null)} aria-label={t.common.close}
                className="grid size-4 shrink-0 place-items-center rounded text-brand-ink/70 hover:bg-shell-3 hover:text-brand-ink">×</button>
            </div>
          )}
        </div>
        {trips.length === 0 && <p className="p-6 text-center text-sm text-ink-dim">{t.trips.empty}</p>}
        <ul>
          {trips.map((trip) => (
            <li key={trip.id}>
              <button onClick={() => open(trip)} className={`w-full border-b border-line px-4 py-3 text-start transition hover:bg-shell-2 ${selected?.id === trip.id ? 'bg-brand-soft' : ''}`}>
                <div className="flex justify-between text-sm font-semibold text-ink">
                  <span>{formatTime(trip.startedAt, t.dateLocale)}</span>
                  <span>{trip.endedAt ? `${durationMinutes(trip)} ${t.trips.min}` : t.trips.running}</span>
                </div>
                <div className="mt-1 flex justify-between text-xs text-ink-dim">
                  <span>{km(trip.distanceM)} {t.trips.km}</span>
                  <span>{t.trips.maxSpeed} {Math.round(trip.maxSpeedKmh)} {t.vehicle.kmh}</span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="order-1 flex min-h-0 flex-1 flex-col md:order-2">
        <div className="relative min-h-0 flex-1">
          <TripMap points={points} index={index} />
          {!selected && <div className="absolute inset-x-0 top-4 z-[1000] mx-auto w-fit rounded-xl bg-shell/95 px-4 py-2 text-sm font-medium text-ink shadow-lg ring-1 ring-line">{t.trips.pick}</div>}
        </div>
        {points.length > 0 && <TripReplayControls points={points} index={index} playing={playing} onIndex={setIndex} speed={speed} onSpeed={setSpeed}
          onToggle={() => { if (!playing && index >= points.length - 1) setIndex(0); setPlaying((p) => !p); }} />}
        {points.length > 0 && (
          <div className="shrink-0 border-t border-line bg-shell">
            <div className="flex flex-wrap items-center gap-1 border-b border-line px-2" role="tablist">
              {METRICS.map((m) => (
                <button key={m} type="button" role="tab" aria-selected={metric === m} onClick={() => setMetric(m)}
                  className={`relative h-9 px-3 text-[12px] transition ${metric === m ? 'font-semibold text-brand after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:bg-brand' : 'text-ink-dim hover:text-ink'}`}>
                  {t.trips.metric[m]}
                </button>
              ))}
            </div>
            <MetricChart points={points} metric={metric} label={t.trips.metric[metric]} empty={t.trips.noMetric} />
          </div>
        )}
      </section>
    </div>
  );
}
