'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { Geofence } from '@/lib/types';
import type { MenuAction } from '@/components/ui/RowMenu';
import { FenceIcon, FolderIcon, KebabIcon, ListIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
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
  onToggleVisible: (fence: Geofence) => void;
  menuFor: (fence: Geofence) => MenuAction[];
  canEdit: boolean;
  /** The form takes the panel over, the way the platform opens it in the same frame. */
  children?: React.ReactNode;
  replacing: boolean;
}

/**
 * The floating frame the platform puts over the map: a titled header, one toolbar row with the
 * add button, the list toggle and the search, the eye row, and the zones under them.
 */
export function GeofencePanel({
  fences, query, onQuery, showZones, onShowZones, selectedId, onSelect, onAdd, onTableView, onToggleVisible, menuFor, canEdit, children, replacing,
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

  return (
    <div ref={box} className="pointer-events-auto flex w-[275px] flex-col overflow-hidden rounded-[10px] bg-shell shadow-[0_6px_24px_rgba(10,21,48,0.18)] ring-1 ring-black/5">
      <div className="relative flex h-[50px] shrink-0 items-center gap-1 border-b border-line px-2">
        <span className="grid size-6 shrink-0 place-items-center text-brand"><FenceIcon className="size-[14px]" /></span>
        <h1 className="min-w-0 flex-1 truncate text-[13px] font-bold text-ink">{t.geofences.title}</h1>
        <button type="button" onClick={() => setMenu((v) => !v)} aria-label={t.geofences.groups} aria-expanded={menu}
          className="grid size-7 shrink-0 place-items-center rounded-[6px] text-ink-dim transition hover:bg-shell-2">
          <KebabIcon className="size-4" />
        </button>
        {menu && (
          <div className="absolute end-2 top-[44px] z-20 w-[150px] rounded-[8px] bg-shell py-1 shadow-lg ring-1 ring-line">
            <button type="button" disabled className="flex h-[32px] w-full items-center gap-2 px-2 text-start text-[12px] text-ink-dim">
              <FolderIcon className="size-4" />{t.geofences.groups}
              <span className="ms-auto rounded-full bg-shell-3 px-1.5 text-[9px]">{t.nav.soon}</span>
            </button>
          </div>
        )}
      </div>

      {replacing ? children : (
        <>
          <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-2">
            {onAdd && (
              <button type="button" onClick={onAdd} aria-label={t.geofences.add} title={t.geofences.add}
                className="grid h-[34px] w-[52px] shrink-0 place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
                <PlusIcon className="size-3.5" />
              </button>
            )}
            <button type="button" onClick={onTableView} aria-label={t.geofences.list} title={t.geofences.list}
              className="grid h-[34px] w-[53px] shrink-0 place-items-center rounded-[8px] text-brand transition hover:bg-shell-2">
              <ListIcon className="size-[15px]" />
            </button>
            <div className="relative h-[34px] min-w-0 flex-1 overflow-hidden rounded-[20px] border border-[#DDE3E8] bg-[#F3F5F7]">
              <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t.geofences.search}
                aria-label={t.geofences.search}
                className="h-full w-full border-0 bg-[#F3F5F7] ps-[33px] pe-2 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
              <SearchIcon className="pointer-events-none absolute start-[13px] top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
            </div>
            <button type="button" disabled title={t.geofences.groups} aria-label={t.geofences.groups}
              className="grid size-7 shrink-0 place-items-center rounded-[6px] text-brand disabled:opacity-60">
              <FolderIcon className="size-4" />
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-2 border-b border-line px-2 py-2">
            <button type="button" role="switch" aria-checked={!showZones} onClick={() => onShowZones(!showZones)}
              className="flex h-[26px] items-center gap-1.5 rounded-full border border-[#E8D9B4] bg-[#FFF9E9] px-2 text-[11px] text-ink">
              <span className={`grid size-3.5 place-items-center rounded-full ${showZones ? 'bg-brand' : 'bg-[#D9DEE5]'}`} />
              {t.geofences.show}
            </button>
            {!showZones && <span className="min-w-0 flex-1 truncate text-[10px] text-ink-dim">{t.geofences.hiddenOnMap}</span>}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {fences.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-8 text-center">
                <SearchIcon className="size-8 text-[#C9D1DC]" />
                <p className="text-[12px] text-ink-dim">{t.geofences.empty}</p>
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
