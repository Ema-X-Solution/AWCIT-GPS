'use client';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { Vehicle } from '@/lib/types';
import type { MenuAction } from '@/components/ui/RowMenu';
import { RowMenu } from '@/components/ui/RowMenu';
import { STATUS_COLOR } from '@/components/ui/StatusBadge';
import { GaugeIcon } from '@/components/ui/icons';

interface Props {
  vehicle: Vehicle;
  selected: boolean;
  onSelect: () => void;
  menu: MenuAction[];
}

/**
 * One vehicle in the floating list, two lines the way the platform shows it: the name with
 * the speed beside it, then the state and when it last reported. The dot carries the colour.
 */
export function VehicleRow({ vehicle: v, selected, onSelect, menu }: Props) {
  const t = useT();
  const onKey = (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(); } };

  return (
    <li>
      <div role="button" tabIndex={0} onClick={onSelect} onKeyDown={onKey} aria-pressed={selected}
        className={`group flex cursor-pointer items-start gap-2 border-b border-line px-2.5 py-2 transition ${selected ? 'bg-brand-soft' : 'hover:bg-shell-2'}`}>
        <input type="checkbox" checked={selected} onChange={onSelect} onClick={(e) => e.stopPropagation()}
          aria-label={`${t.list.select} ${v.name}`} className="mt-0.5 size-4 shrink-0 cursor-pointer rounded" />
        <span className="mt-1 size-2 shrink-0 rounded-full" style={{ background: STATUS_COLOR[v.status] }} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[12.5px] font-bold text-ink">{v.name}</span>
            <span className="flex shrink-0 items-center gap-1 text-[10.5px] text-ink-dim">
              <GaugeIcon className="size-3.5" />{Math.round(v.speedKmh ?? 0)} {t.vehicle.kmh}
            </span>
          </div>
          <div className="mt-px flex items-center gap-1.5 text-[10.5px] text-ink-dim">
            <span className="truncate">{t.status[v.status]}</span>
            <span className="ms-auto shrink-0">{timeAgo(v.lastPositionAt, t)}</span>
          </div>
        </div>
        <RowMenu label={t.menu.label} soonLabel={t.nav.soon} items={menu} className="mt-0.5" />
      </div>
    </li>
  );
}
