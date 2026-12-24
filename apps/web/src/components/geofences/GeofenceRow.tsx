'use client';
import { useT } from '@/lib/i18n';
import type { Geofence } from '@/lib/types';
import { RowMenu, type MenuAction } from '@/components/ui/RowMenu';
import { EyeIcon, EyeOffIcon } from '@/components/ui/icons';

interface Props {
  fence: Geofence;
  selected: boolean;
  canEdit: boolean;
  onSelect: () => void;
  onToggleVisible: () => void;
  menu: MenuAction[];
}

/**
 * One zone in the panel: the eye that puts it on the map, its colour, its name with the shape
 * under it, and the row's own menu.
 */
export function GeofenceRow({ fence, selected, canEdit, onSelect, onToggleVisible, menu }: Props) {
  const t = useT();
  return (
    <li className="relative px-1">
      <div role="button" tabIndex={0} onClick={onSelect} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(); } }}
        aria-pressed={selected}
        className={`group flex h-[51px] cursor-pointer items-center gap-2 rounded-[10px] border px-1 transition ${selected ? 'border-[#0AA5CA] bg-[#F3F5F7]' : 'border-transparent hover:bg-[#F3F5F7]'}`}>
        <button type="button" onClick={(e) => { e.stopPropagation(); onToggleVisible(); }} disabled={!canEdit}
          aria-label={t.geofences.visible} aria-pressed={fence.visible}
          className={`grid size-6 shrink-0 place-items-center rounded-[6px] transition ${fence.visible ? 'text-brand' : 'text-ink-dim'} disabled:opacity-50`}>
          {fence.visible ? <EyeIcon className="size-4" /> : <EyeOffIcon className="size-4" />}
        </button>

        <span aria-hidden className="size-3 shrink-0 rounded-full ring-1 ring-black/10" style={{ backgroundColor: fence.color }} />

        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px]" style={{ color: 'rgb(76,78,97)' }} title={fence.name}>{fence.name}</div>
          <div className="truncate text-[10px]" style={{ color: 'rgb(170,179,192)' }}>
            {fence.shape === 'circle' ? t.geofences.types.circle : t.geofences.types.polygon}
          </div>
        </div>

        <RowMenu label={t.geofences.rowOptions} soonLabel={t.nav.soon} items={menu}
          className={`shrink-0 transition ${selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`} />
      </div>
      {!selected && (
        <span aria-hidden className="pointer-events-none absolute inset-x-1 bottom-0 h-px"
          style={{ background: 'linear-gradient(90deg,#ffffff,#DDE3E8,#ffffff)' }} />
      )}
    </li>
  );
}
