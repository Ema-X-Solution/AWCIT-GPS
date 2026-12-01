import { t } from '@/lib/i18n';
import { VehicleStatus } from '@/lib/types';

export const STATUS_COLOR: Record<VehicleStatus, string> = {
  moving: '#2fd28a',
  stopped: '#f2b632',
  offline: '#6b7690',
};

export function StatusBadge({ status }: { status: VehicleStatus }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className="size-2 rounded-full" style={{ background: STATUS_COLOR[status] }} />
      {t.status[status]}
    </span>
  );
}
