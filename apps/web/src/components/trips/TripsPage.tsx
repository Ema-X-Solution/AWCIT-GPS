'use client';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { dayRange, durationMinutes, km, ReplaySpeed, replayStepMs } from '@/lib/trip-format';
import { TrackPoint, Trip, Vehicle } from '@/lib/types';
import { TripReplayControls } from './TripReplayControls';

const TripMap = dynamic(() => import('./TripMap'), { ssr: false });
const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD in local time
const field = 'rounded-lg border border-navy-700 bg-navy-950 px-3 py-2 text-sm outline-none focus:border-electric';

export function TripsPage() {
  const t = useT();
  const params = useSearchParams();
  const wantedVehicle = params.get('vehicle');
  const autoReplay = useRef(params.get('replay') === '1');
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [date, setDate] = useState(today());
  const [trips, setTrips] = useState<Trip[]>([]);
  const [selected, setSelected] = useState<Trip | null>(null);
  const [points, setPoints] = useState<TrackPoint[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);

  useEffect(() => {
    api<Vehicle[]>('/vehicles').then((v) => { setVehicles(v); setVehicleId(v.find((x) => x.id === wantedVehicle)?.id ?? v[0]?.id ?? ''); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!vehicleId) return;
    const { from, to } = dayRange(date);
    setSelected(null); setPoints([]);
    api<Trip[]>(`/vehicles/${vehicleId}/trips?from=${from}&to=${to}`).then((list) => {
      setTrips(list);
      // "Replay" from the vehicle card: open the most recent trip of the day and start playing.
      if (autoReplay.current && list.length > 0) {
        autoReplay.current = false;
        void open(list[list.length - 1]).then(() => setPlaying(true));
      }
    });
  }, [vehicleId, date]);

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
      <aside className="order-2 h-2/5 shrink-0 overflow-y-auto border-t border-navy-700 bg-navy-900 md:order-1 md:h-full md:w-80 md:border-e md:border-t-0">
        <div className="space-y-2 border-b border-navy-700 p-3">
          <select className={`${field} w-full`} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} aria-label={t.trips.vehicle}>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          <input className={`${field} w-full`} type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} aria-label={t.trips.date} />
        </div>
        {trips.length === 0 && <p className="p-6 text-center text-sm text-silver-dim">{t.trips.empty}</p>}
        <ul>
          {trips.map((trip) => (
            <li key={trip.id}>
              <button onClick={() => open(trip)} className={`w-full border-b border-navy-800 px-4 py-3 text-start hover:bg-navy-800 ${selected?.id === trip.id ? 'bg-navy-800' : ''}`}>
                <div className="flex justify-between text-sm text-white">
                  <span>{formatTime(trip.startedAt, t.dateLocale)}</span>
                  <span>{trip.endedAt ? `${durationMinutes(trip)} ${t.trips.min}` : t.trips.running}</span>
                </div>
                <div className="mt-1 flex justify-between text-xs text-silver-dim">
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
          {!selected && <div className="absolute inset-x-0 top-4 z-[1000] mx-auto w-fit rounded-xl bg-navy-900/90 px-4 py-2 text-sm">{t.trips.pick}</div>}
        </div>
        {points.length > 0 && <TripReplayControls points={points} index={index} playing={playing} onIndex={setIndex} speed={speed} onSpeed={setSpeed}
          onToggle={() => { if (!playing && index >= points.length - 1) setIndex(0); setPlaying((p) => !p); }} />}
      </section>
    </div>
  );
}
