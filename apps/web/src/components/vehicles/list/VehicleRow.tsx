'use client';
import { useEffect, useRef, useState } from 'react';
import { formatTableTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import type { Vehicle, VehicleStatus } from '@/lib/types';
import { STATUS_COLOR } from '@/components/ui/StatusBadge';
import type { MenuAction } from '@/components/ui/RowMenu';
import { RowMenu } from '@/components/ui/RowMenu';

interface Props {
  vehicle: Vehicle;
  selected: boolean;
  onSelect: () => void;
  /** Drawn on the map: the checkbox in the row, checked for every visible vehicle by default. */
  visible: boolean;
  onToggleVisible: () => void;
  menu: MenuAction[];
}

/**
 * The platform's connection light. Its colour is the vehicle's status colour, the same one the map
 * arrow and the status badge paint, so a vehicle reads alike in the list, on the map and in the
 * cluster card: green moving, amber standing with the engine on, red standing with it off, grey once
 * it stops reporting. The chip's word keeps the list's own vocabulary (online / ACK / offline).
 */
export function link(status: VehicleStatus, online: boolean, speedKmh: number | null): { color: string; key: 'online' | 'ack' | 'offline' } {
  const key = !online ? 'offline' : (speedKmh ?? 0) > 0 ? 'online' : 'ack';
  return { color: STATUS_COLOR[status], key };
}

/**
 * One vehicle in the floating list, to the platform's numbers: a 51px row with no gap to its
 * neighbour, a 10px wrapper that lights up on hover, a hairline divider under it, and from the
 * right the checkbox, the name with its time under it, the speed, the connection light and the
 * kebab, which only shows on hover or on the selected row.
 */
export function VehicleRow({ vehicle: v, selected, onSelect, visible, onToggleVisible, menu }: Props) {
  const t = useT();
  // The speed pops only when the number actually changes: a report that repeats the same speed
  // leaves the row still, and the first paint is not a change either.
  const speed = Math.round(v.speedKmh ?? 0);
  const [pops, setPops] = useState(0);
  const lastSpeed = useRef<number | null>(null);
  useEffect(() => {
    if (lastSpeed.current === null) { lastSpeed.current = speed; return; }
    if (lastSpeed.current !== speed) { lastSpeed.current = speed; setPops((n) => n + 1); }
  }, [speed]);
  // The row opens the vehicle, as the platform does: a click anywhere but the checkbox selects it and
  // brings up its cards. The checkbox is the vehicle's map switch and stops its own click, so the two
  // never fight: one picks the vehicle, the other decides whether it is drawn.
  const onKey = (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(); } };
  const light = link(v.status, v.online === true, v.speedKmh);
  const statusLabel = t.status[v.status];

  return (
    <li className="relative px-1">
      <div role="button" tabIndex={0} onClick={onSelect} onKeyDown={onKey} aria-pressed={selected}
        className={`group relative flex h-[51px] cursor-pointer items-center gap-2 rounded-[10px] border px-1 transition ${selected ? 'border-[#0AA5CA] bg-row-hover' : 'border-transparent hover:bg-row-hover'}`}>
        <input type="checkbox" checked={visible} onChange={onToggleVisible} onClick={(e) => e.stopPropagation()}
          aria-label={`${t.list.select} ${v.name}`}
          className="size-4 shrink-0 cursor-pointer rounded-[3.5px] accent-[#0AA5CA]" />

        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] text-row-ink" title={v.name}>{v.name}</div>
          <div className="truncate text-[10px] text-row-sub"><span dir="ltr">{v.lastPositionAt ? formatTableTime(v.lastPositionAt) : t.common.never}</span></div>
        </div>

        {/* The span is keyed on the pop count, so a change remounts it and the animation plays; a
            report that repeats the same speed leaves it alone. The row keeps its 51px height. */}
        <span key={pops} className={`${pops > 0 ? 'speed-pop ' : ''}shrink-0 text-[10px] text-muted`}
          title={`${speed} ${t.vehicle.kmh}`}>
          {speed} {t.vehicle.kmh}
        </span>

        {/* The light names its colour in a 34px chip that appears above it on hover, in the same
            words the badge and the vehicle card use, and never moves the row it sits in. */}
        <span className="group/dot relative grid shrink-0 place-items-center">
          <span className="size-2 rounded-full" style={{ backgroundColor: light.color }} aria-label={statusLabel} role="img" />
          <span className="pointer-events-none absolute bottom-[14px] start-1/2 z-10 hidden h-[34px] min-w-[52px] -translate-x-[calc(50%-12px)] place-items-center whitespace-nowrap rounded-[6px] bg-shell px-2 text-center text-[10px] leading-[34px] text-ink shadow-lg ring-1 ring-line group-hover/dot:grid rtl:translate-x-[calc(50%+12px)]">{statusLabel}</span>
        </span>

        <RowMenu label={t.menu.label} soonLabel={t.nav.soon} items={menu}
          className={`shrink-0 transition ${selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`} />
      </div>
      {!selected && (
        <span aria-hidden className="pointer-events-none absolute inset-x-1 bottom-0 h-px bg-row-divider" />
      )}
    </li>
  );
}
