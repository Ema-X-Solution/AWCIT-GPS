'use client';
import { timeAgo } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { Vehicle } from '@/lib/types';
import type { MenuAction } from '@/components/ui/RowMenu';
import { RowMenu } from '@/components/ui/RowMenu';

interface Props {
  vehicle: Vehicle;
  selected: boolean;
  onSelect: () => void;
  menu: MenuAction[];
}

/**
 * The platform's connection light, in three states rather than two: green while the vehicle is
 * online and moving, red when it is online but standing still (the platform calls that ACK), and
 * black once it stops reporting.
 */
function link(online: boolean, speedKmh: number | null): { color: string; key: 'online' | 'ack' | 'offline' } {
  if (!online) return { color: 'rgb(0,0,0)', key: 'offline' };
  return (speedKmh ?? 0) > 0 ? { color: 'rgb(0,128,0)', key: 'online' } : { color: 'rgb(255,0,0)', key: 'ack' };
}

/**
 * One vehicle in the floating list, to the platform's numbers: a 51px row with no gap to its
 * neighbour, a 10px wrapper that lights up on hover, a hairline divider under it, and from the
 * right the checkbox, the name with its time under it, the speed, the connection light and the
 * kebab, which only shows on hover or on the selected row.
 */
export function VehicleRow({ vehicle: v, selected, onSelect, menu }: Props) {
  const t = useT();
  const onKey = (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(); } };
  const light = link(v.online === true, v.speedKmh);
  const lightLabel = light.key === 'ack' ? 'ACK' : light.key === 'online' ? t.filter.states.online : t.filter.states.offline;

  return (
    <li className="relative px-1">
      <div role="button" tabIndex={0} onClick={onSelect} onKeyDown={onKey} aria-pressed={selected}
        className={`group relative flex h-[51px] cursor-pointer items-center gap-2 rounded-[10px] border px-1 transition ${selected ? 'border-[#0AA5CA] bg-[#F3F5F7]' : 'border-transparent hover:bg-[#F3F5F7]'}`}>
        <input type="checkbox" checked={selected} onChange={onSelect} onClick={(e) => e.stopPropagation()}
          aria-label={`${t.list.select} ${v.name}`}
          className="size-4 shrink-0 cursor-pointer rounded-[3.5px] accent-[#0AA5CA]" />

        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px]" style={{ color: 'rgb(76,78,97)' }} title={v.name}>{v.name}</div>
          <div className="truncate text-[10px]" style={{ color: 'rgb(170,179,192)' }}>{timeAgo(v.lastPositionAt, t)}</div>
        </div>

        <span className="shrink-0 text-[10px] text-[#6B7485]" title={`${Math.round(v.speedKmh ?? 0)} ${t.vehicle.kmh}`}>
          {Math.round(v.speedKmh ?? 0)} {t.vehicle.kmh}
        </span>

        {/* The light carries its state in a 52x34 chip that appears above it on hover. */}
        <span className="group/dot relative grid shrink-0 place-items-center">
          <span className="size-2 rounded-full" style={{ backgroundColor: light.color }} aria-label={lightLabel} role="img" />
          <span className="pointer-events-none absolute bottom-[14px] start-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-[6px] bg-[#0a1530] px-2 py-[7px] text-[10px] text-white shadow group-hover/dot:block rtl:translate-x-1/2"
            style={{ width: 52, height: 34 }}>{lightLabel}</span>
        </span>

        <RowMenu label={t.menu.label} soonLabel={t.nav.soon} items={menu}
          className={`shrink-0 transition ${selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`} />
      </div>
      {!selected && (
        <span aria-hidden className="pointer-events-none absolute inset-x-1 bottom-0 h-px"
          style={{ background: 'linear-gradient(90deg,#ffffff,#DDE3E8,#ffffff)' }} />
      )}
    </li>
  );
}
