'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { Geofence } from '@/lib/types';
import type { MenuAction } from '@/components/ui/RowMenu';
import {
  ChevronIcon, EyeIcon, EyeOffIcon, FenceIcon, FolderIcon, KebabIcon, ListIcon, PlusIcon, SearchIcon,
} from '@/components/ui/icons';
import { GeofenceRow } from './GeofenceRow';

interface Props {
  fences: Geofence[];
  query: string;
  onQuery: (q: string) => void;
  showZones: boolean;
  onShowZones: (on: boolean) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onAdd?: () => void;
  onTableView: () => void;
  onGroups: () => void;
  onToggleVisible: (fence: Geofence) => void;
  menuFor: (fence: Geofence) => MenuAction[];
  canEdit: boolean;
  /** The form takes the panel over, the way the platform opens it in the same frame. */
  children?: React.ReactNode;
  replacing: boolean;
  folded: boolean;
  onFold: (folded: boolean) => void;
}

/**
 * The floating frame the platform puts over the map, to its measurements: a 330px card that hugs
 * its content, a 57px header carrying the fold arrow, the zone icon, the title and the menu, a
 * 58px toolbar with the search, the list toggle and the add button, a 24px filter row, the
 * hidden-on-the-map notice and the zones under them.
 */
export function GeofencePanel({
  fences, query, onQuery, showZones, onShowZones, selectedId, onSelect, onAdd, onTableView, onGroups,
  onToggleVisible, menuFor, canEdit, children, replacing, folded, onFold,
}: Props) {
  const t = useT();
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menu]);

  if (folded) {
    return (
      <button type="button" onClick={() => onFold(false)} title={t.geofences.unfold} aria-label={t.geofences.unfold}
        className="pointer-events-auto grid size-[35px] shrink-0 place-items-center rounded-[10px] bg-shell text-[#6B7485] shadow-[0_6px_24px_rgba(10,21,48,0.18)] ring-1 ring-black/5 transition hover:bg-shell-2">
        <ChevronIcon className="size-[18px] rtl:rotate-180" />
      </button>
    );
  }

  return (
    <div ref={box} className="pointer-events-auto flex max-h-full w-[330px] flex-col overflow-hidden rounded-[12px] bg-shell shadow-[0_6px_24px_rgba(10,21,48,0.18)] ring-1 ring-black/5">
      <div className="relative flex h-14 shrink-0 items-center gap-1.5 border-b border-line px-3">
        <button type="button" onClick={() => onFold(true)} title={t.geofences.fold} aria-label={t.geofences.fold}
          className="grid size-8 shrink-0 place-items-center rounded-[8px] text-[#6B7485] transition hover:bg-shell-2">
          <ChevronIcon className="size-[18px] rtl:rotate-180" />
        </button>
        <FenceIcon className="size-4 shrink-0 text-brand" />
        <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">{t.geofences.title}</h1>
        <button type="button" onClick={() => setMenu((v) => !v)} aria-label={t.geofences.groups} aria-expanded={menu}
          className="grid size-8 shrink-0 place-items-center rounded-[8px] text-[#6B7485] transition hover:bg-shell-2">
          <KebabIcon className="size-[15px]" />
        </button>
        {menu && (
          <div className="absolute end-3 top-[52px] z-20 w-[160px] rounded-[10px] bg-shell py-1 shadow-lg ring-1 ring-line">
            <button type="button" onClick={() => { setMenu(false); onGroups(); }}
              className="flex h-[36px] w-full items-center px-3 text-start text-[13px] text-ink transition hover:bg-shell-2">
              {t.geofences.groups}
            </button>
          </div>
        )}
      </div>

      {replacing ? children : (
        <>
          <div className="flex h-[58px] shrink-0 items-center gap-2 px-[8px] py-[12px]">
            <div className="relative h-[34px] min-w-0 flex-1 overflow-hidden rounded-[20px] bg-[#F3F5F7]">
              <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t.geofences.search}
                aria-label={t.geofences.search}
                className="h-full w-full border-0 bg-[#F3F5F7] ps-[36px] pe-3 text-[12px] font-medium text-ink outline-none placeholder:text-[#C5CAD3]" />
              <SearchIcon className="pointer-events-none absolute start-[13px] top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
            </div>
            <button type="button" onClick={onTableView} aria-label={t.geofences.list} title={t.geofences.list}
              className="grid h-[34px] w-[53px] shrink-0 place-items-center rounded-[8px] text-brand transition hover:bg-shell-2">
              <ListIcon className="size-[15px]" />
            </button>
            {onAdd && (
              <button type="button" onClick={onAdd} aria-label={t.geofences.add} title={t.geofences.add}
                className="grid h-[34px] w-[52px] shrink-0 place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
                <PlusIcon className="size-[14px]" />
              </button>
            )}
          </div>

          <div className="flex h-[24px] shrink-0 items-center gap-2 px-[8px]">
            <button type="button" onClick={onGroups} title={t.geofences.groups} aria-label={t.geofences.groups}
              className="grid h-[24px] w-[36px] shrink-0 place-items-center rounded-[6px] text-brand transition hover:bg-shell-2">
              <FolderIcon className="size-[18px]" />
            </button>
            {/* The platform keeps the zones-on-the-map switch in the map rail; this screen has no rail, so it sits here. */}
            <button type="button" role="switch" aria-checked={showZones} onClick={() => onShowZones(!showZones)}
              title={showZones ? t.geofences.hideZones : t.geofences.show} aria-label={showZones ? t.geofences.hideZones : t.geofences.show}
              className={`grid h-[24px] w-[36px] shrink-0 place-items-center rounded-[6px] transition hover:bg-shell-2 ${showZones ? 'text-brand' : 'text-ink-dim'}`}>
              {showZones ? <EyeIcon className="size-[18px]" /> : <EyeOffIcon className="size-[18px]" />}
            </button>
          </div>

          {!showZones && (
            <div className="mx-2 mt-1 flex h-[44px] shrink-0 items-center gap-2 rounded-[12px] bg-[#FEFAF5] py-2 ps-3 pe-2">
              <EyeOffIcon className="size-4 shrink-0 text-[#E9A23B]" />
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[#572A00]">{t.geofences.hiddenOnMap}</span>
              <button type="button" onClick={() => onShowZones(true)}
                className="flex h-[26px] shrink-0 items-center gap-1 rounded-[4px] bg-white px-2 text-[12px] font-medium text-[#572A00] transition hover:bg-[#FFF7E6]">
                <EyeIcon className="size-3" />{t.geofences.show}
              </button>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {fences.length === 0 ? (
              <div className="flex h-[93px] flex-col items-center justify-center gap-2 p-4 text-center">
                <SearchIcon className="size-8 text-[#AAB3C0]" />
                <p className="text-[14px] text-[#AAB3C0]">{t.geofences.empty}</p>
              </div>
            ) : (
              <ul className="py-1">
                {fences.map((f) => (
                  <GeofenceRow key={f.id} fence={f} selected={selectedId === f.id} canEdit={canEdit}
                    onSelect={() => onSelect(f.id)} onToggleVisible={() => onToggleVisible(f)} menu={menuFor(f)} />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
