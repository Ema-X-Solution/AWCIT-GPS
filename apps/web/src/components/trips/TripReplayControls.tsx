import { formatTime } from '@/lib/format';
import { t } from '@/lib/i18n';
import { TrackPoint } from '@/lib/types';

interface Props { points: TrackPoint[]; index: number; playing: boolean; onIndex: (i: number) => void; onToggle: () => void }

/** Play/pause and a timeline slider for the trip replay. */
export function TripReplayControls({ points, index, playing, onIndex, onToggle }: Props) {
  const p = points[index];
  return (
    <div className="flex items-center gap-4 border-t border-navy-700 bg-navy-900 p-3">
      <button onClick={onToggle} className="w-20 rounded-lg bg-electric px-3 py-2 text-sm font-bold text-white hover:bg-electric-600">
        {playing ? t.trips.pause : t.trips.play}
      </button>
      <input type="range" dir="ltr" min={0} max={Math.max(points.length - 1, 0)} value={index} onChange={(e) => onIndex(Number(e.target.value))} className="flex-1 accent-[#2f7cff]" />
      {p && (
        <div className="w-44 text-end text-xs">
          <div className="text-white">{formatTime(p.ts)}</div>
          <div className="text-silver-dim">{Math.round(p.speedKmh)} {t.vehicle.kmh}</div>
        </div>
      )}
    </div>
  );
}
