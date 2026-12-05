import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { REPLAY_SPEEDS, ReplaySpeed } from '@/lib/trip-format';
import { TrackPoint } from '@/lib/types';

interface Props {
  points: TrackPoint[]; index: number; playing: boolean; speed: ReplaySpeed;
  onIndex: (i: number) => void; onToggle: () => void; onSpeed: (s: ReplaySpeed) => void;
}

/** Play/pause, speed (1x to 8x) and a timeline slider for the trip replay. */
export function TripReplayControls({ points, index, playing, speed, onIndex, onToggle, onSpeed }: Props) {
  const t = useT();
  const p = points[index];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-navy-700 bg-navy-900 p-3">
      <button onClick={onToggle} className="w-20 rounded-lg bg-electric px-3 py-2 text-sm font-bold text-white hover:bg-electric-600">
        {playing ? t.trips.pause : t.trips.play}
      </button>
      <div dir="ltr" role="group" aria-label={t.trips.speed} className="flex overflow-hidden rounded-lg border border-navy-700 text-xs font-bold">
        {REPLAY_SPEEDS.map((s) => (
          <button key={s} onClick={() => onSpeed(s)} aria-pressed={speed === s}
            className={`px-3 py-2 ${speed === s ? 'bg-electric text-white' : 'bg-navy-800 hover:bg-navy-700'}`}>{s}x</button>
        ))}
      </div>
      {p && (
        <div className="ms-auto w-36 text-end text-xs">
          <div className="text-white">{formatTime(p.ts, t.dateLocale)}</div>
          <div className="text-silver-dim">{Math.round(p.speedKmh)} {t.vehicle.kmh}</div>
        </div>
      )}
      <input type="range" dir="ltr" min={0} max={Math.max(points.length - 1, 0)} value={index} onChange={(e) => onIndex(Number(e.target.value))} className="order-last w-full accent-[#2f7cff] md:order-none md:w-auto md:flex-1" />
    </div>
  );
}
