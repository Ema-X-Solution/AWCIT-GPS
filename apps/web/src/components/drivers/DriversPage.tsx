'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { tokenRole } from '@/lib/auth';
import type { Driver } from '@/lib/types';
import { GearIcon, KebabIcon, PlusIcon, SearchIcon, TrashIcon } from '@/components/ui/icons';
import { cellValue, drawnColumns, pageBounds, tableWidth, type DriverColumnKey } from '@/lib/drivers';
import { DriverDialog } from './DriverDialog';
import { DriverSettingsDialog } from './DriverSettingsDialog';
import { VehiclePicker } from './VehiclePicker';
import { useDrivers } from './useDrivers';

/** The platform's small sort glyph: two arrows, the active one darker. */
function SortGlyph({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 8 12" aria-hidden className={`size-[9px] shrink-0 ${active ? 'text-ink' : 'text-ink-dim/70'}`}>
      <path d="M4 0.5 7 4H1z" fill="currentColor" />
      <path d="M4 11.5 1 8h6z" fill="currentColor" />
    </svg>
  );
}

/**
 * «السائقين»: the platform's drivers screen.
 *
 * The toolbar holds the «مع الأجهزة» filter, the search box and the + that opens «سائق». Under it is
 * one table whose columns, widths and row heights are the platform's own, with the gear in its header
 * (the settings dialog) and a ⋮ on each row (activity log, edit, delete). Below the table sit the page
 * control and the rows-per-page choice.
 */
export function DriversPage() {
  const t = useT();
  // Reading the drivers is every account's; adding, editing and deleting are the administrator's.
  const isAdmin = tokenRole() === 'admin';
  const {
    rows, total, vehicles, query, setQuery, filterVehicleIds, setFilterVehicleIds,
    page, setPage, prefs, savePrefs, loading, failed, dialog, setDialog,
    settingsOpen, setSettingsOpen, removing, setRemoving, toast, setToast, refresh, remove,
  } = useDrivers();
  const [menu, setMenu] = useState<{ driver: Driver; top: number; left: number } | null>(null);
  const menuBox = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => { if (menuBox.current && !menuBox.current.contains(e.target as Node)) setMenu(null); };
    const onScroll = () => setMenu(null);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('scroll', onScroll, true); };
  }, [menu]);

  const columns = drawnColumns(prefs);
  const { first, last, pages } = pageBounds(total, page, prefs.pageSize);

  const header = (key: DriverColumnKey) => {
    switch (key) {
      case 'nationalId': return t.drivers.nationalId;
      case 'name': return t.drivers.name;
      case 'currentVehicle': return t.drivers.currentVehicleColumn;
      case 'rfid': return t.drivers.rfid;
      case 'phone': return t.drivers.phone;
      case 'email': return t.drivers.email;
      case 'description': return t.drivers.description;
      case 'vehicles': return t.drivers.vehicles;
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      <div className="flex flex-wrap items-center gap-2 px-4 pb-2 pt-3">
        <div className="w-[170px]">
          <VehiclePicker vehicles={vehicles} selected={filterVehicleIds} onChange={(ids) => { setFilterVehicleIds(ids); setPage(1); }}
            placeholder={t.drivers.withVehicles} ariaLabel={t.drivers.withVehicles}
            labels={{ search: t.drivers.search, selectAll: t.drivers.selectAll, close: t.drivers.close, notInGroup: t.drivers.notInGroup, empty: t.drivers.empty }} />
        </div>
        <div className="relative w-[240px]">
          <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.drivers.search} aria-label={t.drivers.search}
            className="h-[34px] w-full rounded-[10px] bg-shell-2 ps-8 pe-3 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:ring-brand" />
        </div>
        {isAdmin && (
          <button type="button" onClick={() => setDialog({ open: true, driver: null })} aria-label={t.drivers.addTitle}
            data-testid="driver-add"
            className="ms-auto grid h-[34px] w-[52px] place-items-center rounded-[10px] bg-brand text-white transition hover:bg-brand-strong">
            <PlusIcon className="size-4" />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-4">
        <table className="table-fixed border-collapse text-[12px] text-ink" style={{ width: tableWidth(prefs) }}>
          <colgroup>
            {columns.map((c) => <col key={c.key} style={{ width: c.width }} />)}
            <col style={{ width: 36 }} />
          </colgroup>
          <thead className="sticky top-0 z-10 bg-shell shadow-[0_1px_0_0_var(--color-line)]">
            <tr className="h-[35px] text-[12px] font-medium text-ink">
              {columns.map((c) => (
                <th key={c.key} scope="col" className="px-3 text-start">
                  {c.sortable ? (
                    <button type="button" onClick={() => savePrefs({
                      ...prefs, sort: c.key,
                      dir: prefs.sort === c.key && prefs.dir === 'asc' ? 'desc' : 'asc',
                    })} aria-label={`${header(c.key)} · ${prefs.sort === c.key && prefs.dir === 'desc' ? t.drivers.desc : t.drivers.asc}`}
                      className="flex items-center gap-1.5 text-start hover:text-brand">
                      {header(c.key)}
                      <SortGlyph active={prefs.sort === c.key} />
                    </button>
                  ) : (
                    <span className="flex items-center gap-1.5">{header(c.key)}</span>
                  )}
                </th>
              ))}
              <th scope="col" className="px-1">
                <button type="button" onClick={() => setSettingsOpen(true)} aria-label={t.drivers.settingsTitle}
                  data-testid="driver-settings"
                  className="grid size-7 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
                  <GearIcon className="size-3.5" />
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((driver) => (
              <tr key={driver.id} data-testid={`driver-row-${driver.id}`} className="h-[31px] border-b border-line hover:bg-shell-2">
                {columns.map((c) => (
                  <td key={c.key} className="truncate px-3">{cellValue(driver, c.key)}</td>
                ))}
                <td className="px-1 text-center">
                  <button type="button" aria-label={`${t.drivers.menu} · ${driver.name}`} aria-haspopup="menu"
                    aria-expanded={menu?.driver.id === driver.id}
                    onClick={(e) => {
                      if (menu?.driver.id === driver.id) { setMenu(null); return; }
                      const r = e.currentTarget.getBoundingClientRect();
                      setMenu({ driver, top: r.bottom + 4, left: Math.max(8, r.left) });
                    }}
                    className="grid size-7 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
                    <KebabIcon className="size-3" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {!loading && rows.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-16 text-center text-ink-dim" data-testid="drivers-empty">
            <SearchIcon className="size-8" />
            <p className="text-[13px]">{t.drivers.empty}</p>
          </div>
        )}
        {loading && rows.length === 0 && <p className="py-8 text-center text-[12px] text-ink-dim">{t.common.loading}</p>}
        {failed && <p className="py-4 text-center text-[12px] font-semibold text-red-600">{t.common.error}</p>}
      </div>

      <div className="flex items-center gap-4 px-4 py-2 text-[12px] text-ink-dim">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1}
            aria-label="previous" className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">›</button>
          <span className="grid size-6 place-items-center rounded-lg border border-line text-ink">{Math.min(page, pages)}</span>
          <button type="button" onClick={() => setPage(Math.min(pages, page + 1))} disabled={page >= pages}
            aria-label="next" className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">‹</button>
        </div>
        <label className="ms-auto flex items-center gap-1.5">
          <span>{t.drivers.rowsPerPage}</span>
          <select value={prefs.pageSize} onChange={(e) => savePrefs({ ...prefs, pageSize: Number(e.target.value) })}
            aria-label={t.drivers.rowsPerPage}
            className="h-7 rounded-lg bg-shell-2 px-1.5 text-[12px] text-ink outline-none focus:ring-brand">
            {[20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <span className="tabular-nums text-ink">{t.drivers.rowsRange(first, last, total)}</span>
      </div>

      {menu && (
        <div ref={menuBox} role="menu" aria-label={t.drivers.menu} style={{ top: menu.top, left: menu.left }}
          className="fixed z-[2000] w-44 rounded-[10px] bg-shell p-2 shadow-[0_5px_12px_rgba(0,0,0,0.3)] ring-1 ring-line">
          <div className="flex flex-col">
            <button type="button" role="menuitem" disabled aria-disabled title={t.drivers.soon}
              className="flex h-[34px] items-center gap-2 rounded-[6px] px-2 text-[12px] text-ink-dim opacity-60">
              {t.drivers.menuActivity}
            </button>
            {isAdmin && (
              <button type="button" role="menuitem" onClick={() => { setDialog({ open: true, driver: menu.driver }); setMenu(null); }}
                className="flex h-[34px] items-center rounded-[6px] px-2 text-[12px] text-ink hover:bg-shell-2">
                {t.drivers.menuEdit}
              </button>
            )}
            {isAdmin && (
              <button type="button" role="menuitem" onClick={() => { setRemoving(menu.driver); setMenu(null); }}
                className="flex h-[34px] items-center rounded-[6px] px-2 text-[12px] text-red-600 hover:bg-shell-2">
                {t.drivers.menuDelete}
              </button>
            )}
          </div>
        </div>
      )}

      {removing && (
        <div className="fixed inset-0 z-[2000] grid place-items-center bg-navy-950/55 p-4" onMouseDown={() => setRemoving(null)}>
          <div role="dialog" aria-modal="true" aria-label={t.drivers.confirmTitle} onMouseDown={(e) => e.stopPropagation()}
            className="w-[690px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
            <div className="flex h-14 items-center gap-2 border-b border-line px-5">
              <TrashIcon className="size-4 text-red-600" />
              <h2 className="text-[15px] font-bold text-ink">{t.drivers.confirmTitle}</h2>
            </div>
            <p className="px-5 py-6 text-[13px] text-ink">{t.drivers.confirmBody}</p>
            <div className="flex items-center gap-2 border-t border-line px-5 py-3">
              <button type="button" onClick={() => setRemoving(null)}
                className="h-[34px] rounded-[8px] border border-brand bg-shell px-4 text-[13px] font-semibold text-brand hover:bg-brand/10">
                {t.drivers.cancel}
              </button>
              <button type="button" data-testid="driver-confirm-delete" onClick={() => void remove()}
                className="h-[34px] rounded-[8px] bg-brand px-4 text-[13px] font-bold text-white hover:bg-brand-strong">
                {t.drivers.confirmYes}
              </button>
            </div>
          </div>
        </div>
      )}

      <DriverDialog open={dialog.open} driver={dialog.driver} vehicles={vehicles}
        onClose={() => setDialog({ open: false, driver: null })}
        onSaved={() => { refresh(); setToast(t.drivers.saved); }} />
      <DriverSettingsDialog open={settingsOpen} prefs={prefs} onClose={() => setSettingsOpen(false)} onSave={savePrefs} />

      {toast && (
        <div role="status" data-testid="drivers-toast"
          className="pointer-events-none fixed bottom-6 left-1/2 z-[2100] -translate-x-1/2 rounded-[10px] bg-[#00AD5C] px-4 py-2 text-[13px] font-semibold text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
