import { timeAgo } from '@/lib/format';
import { t } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';
import { StatusBadge } from '../ui/StatusBadge';

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex justify-between gap-4 py-1.5 text-sm"><span className="text-silver-dim">{label}</span><span className="text-white">{value}</span></div>;
}

export function VehicleCard({ vehicle, onClose }: { vehicle: Vehicle; onClose: () => void }) {
  const over = vehicle.status === 'moving' && (vehicle.speedKmh ?? 0) > vehicle.speedLimitKmh;
  return (
    <div className="w-72 rounded-2xl border border-navy-700 bg-navy-900/95 p-4 shadow-2xl backdrop-blur">
      <div className="mb-2 flex items-start justify-between">
        <div>
          <div className="text-lg font-bold text-white">{vehicle.name}</div>
          <StatusBadge status={vehicle.status} />
        </div>
        <button onClick={onClose} className="text-xl leading-none text-silver-dim hover:text-silver" aria-label="close">×</button>
      </div>
      <div className="divide-y divide-navy-800">
        {vehicle.plate && <Row label={t.vehicle.plate} value={vehicle.plate} />}
        <Row label={t.vehicle.speed} value={<span className={over ? 'font-bold text-gold' : ''}>{Math.round(vehicle.speedKmh ?? 0)} {t.vehicle.kmh}</span>} />
        <Row label={t.vehicle.limit} value={`${vehicle.speedLimitKmh} ${t.vehicle.kmh}`} />
        <Row label={t.vehicle.ignition} value={vehicle.ignition === null ? '—' : vehicle.ignition ? t.vehicle.on : t.vehicle.off} />
        <Row label={t.vehicle.lastUpdate} value={timeAgo(vehicle.lastPositionAt)} />
      </div>
    </div>
  );
}
