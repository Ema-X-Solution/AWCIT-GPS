'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { tokenRole } from '@/lib/auth';
import type { Driver } from '@/lib/types';
import { DriversIcon, GearIcon, KebabIcon, PlusIcon, SearchIcon, TrashIcon } from '@/components/ui/icons';
import { AscDescGlyph, AscGlyph, DescGlyph } from '@/components/ui/glyphs';
import type { PageSize } from '@/lib/types';
import { TablePagination } from '@/components/ui/TablePagination';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { cellValue, drawnColumns, pageBounds, tableWidth, type DriverColumnKey } from '@/lib/drivers';
import { DriverDialog } from './DriverDialog';
import { DriverSettingsDialog } from './DriverSettingsDialog';
import { VehiclePicker } from './VehiclePicker';
import { useDrivers } from './useDrivers';

/**
 * «السائقين»: the platform's drivers screen.
 *
 * The toolbar holds the «مع الأجهزة» filter, the search box and the + that opens «سائق». Under it is
 * one table whose columns, widths and row heights are the platform's own, with the gear in its header
 * (the settings dialog) and a ⋮ on each row (activity log, edit, delete). Below the table sits the
 * platform's own footer: rows per page, the page numbers, and the box that jumps to one.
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
  // The platform's own widths, kept as proportions of their sum: the table wears the card's width
  // and the columns keep the platform's ratio, so the frame never needs a sideways bar. Under the md
  // breakpoint the sum comes back as a floor, and the frame scrolls by touch instead.
  const tableMinWidth = tableWidth(prefs);
  const share = (width: number) => `${(width / tableMinWidth) * 100}%`;
  const { pages } = pageBounds(total, page, prefs.pageSize);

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
      {/* The screen's own head, drawn where the reference draws it: its icon and «السائقين» at the
          card's start on a 48px strip, closed by the platform's hairline, so the toolbar and the
          table below it start exactly where they do there. */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <DriversIcon className="size-3.5 shrink-0 text-brand" />
        <h1 className="text-[14px] font-semibold text-ink">{t.drivers.title}</h1>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-3 pb-3 pt-3">
        <div className="relative h-[34px] w-[250px] shrink-0 max-sm:order-first max-sm:w-full">
          <SearchIcon className="pointer-events-none absolute start-[11px] top-1/2 size-3 -translate-y-1/2 text-muted" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.drivers.search} aria-label={t.drivers.search}
            className="h-[34px] w-full rounded-[10px] bg-shell-2 ps-[30px] pe-3 text-[12px] font-medium text-ink outline-none placeholder:text-muted" />
        </div>
        <div className="h-[34px] w-[170px] shrink-0">
          <VehiclePicker vehicles={vehicles} selected={filterVehicleIds} onChange={(ids) => { setFilterVehicleIds(ids); setPage(1); }}
            placeholder={t.drivers.withVehicles} ariaLabel={t.drivers.withVehicles}
            fieldClassName="flex h-[34px] w-full items-center gap-1.5 rounded-[10px] border border-[#dde3e8] bg-shell px-3 text-[12px] font-medium"
            labels={{ search: t.drivers.search, selectAll: t.drivers.selectAll, close: t.drivers.close, notInGroup: t.drivers.notInGroup, empty: t.drivers.empty }} />
        </div>
        {isAdmin && (
          <button type="button" onClick={() => setDialog({ open: true, driver: null })} aria-label={t.drivers.addTitle}
            data-testid="driver-add"
            className="ms-auto grid h-[34px] w-[52px] shrink-0 place-items-center rounded-lg bg-[#0aa5ca] text-white transition hover:bg-[#0a94b8]">
            <PlusIcon className="size-[14px]" />
          </button>
        )}
      </div>

      <div className="scroll-x-hidden min-w-0 flex-1 overflow-auto bg-shell">
        <table className="drivers-table table-fixed border-collapse border-b border-line bg-shell text-[12px] text-[#30313d]"
          style={{ ['--drivers-table-min' as string]: `${tableMinWidth}px` }}>
          <colgroup>
            {columns.map((c) => <col key={c.key} style={{ width: share(c.width) }} />)}
            <col style={{ width: share(36) }} />
          </colgroup>
          <thead className="sticky top-0 z-10">
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col"
                  className="h-[35px] whitespace-nowrap border-y border-line bg-shell px-1 py-2 text-start text-[12px] font-medium leading-[18px] text-[#30313d]">
                  {c.sortable ? (
                    <button type="button" onClick={() => savePrefs({
                      ...prefs, sort: c.key,
                      dir: prefs.sort === c.key && prefs.dir === 'asc' ? 'desc' : 'asc',
                    })} aria-label={`${header(c.key)} · ${prefs.sort === c.key && prefs.dir === 'desc' ? t.drivers.desc : t.drivers.asc}`}
                      className="flex w-full items-center gap-1 leading-[18px] hover:text-brand">
                      {prefs.sort === c.key
                        ? (prefs.dir === 'asc'
                          ? <AscGlyph className="size-[18px] shrink-0 text-[#30313d]" />
                          : <DescGlyph className="size-[18px] shrink-0 text-[#30313d]" />)
                        : <AscDescGlyph className="size-[18px] shrink-0 text-row-divider" />}
                      <span className="truncate">{header(c.key)}</span>
                    </button>
                  ) : (
                    <span className="flex items-center gap-1 leading-[18px]">{header(c.key)}</span>
                  )}
                </th>
              ))}
              <th scope="col" className="w-9 border-y border-line bg-shell px-3 py-2 text-center">
                <button type="button" onClick={() => setSettingsOpen(true)} aria-label={t.drivers.settingsTitle} title={t.drivers.settingsTitle}
                  data-testid="driver-settings"
                  className="inline-grid place-items-center text-muted transition hover:text-ink">
                  <GearIcon className="size-3" />
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {loading && <TableSkeleton columns={columns.length} />}
            {!loading && rows.map((driver) => (
              <tr key={driver.id} data-testid={`driver-row-${driver.id}`} className="h-[31px] transition hover:bg-row-hover">
                {columns.map((c, i) => {
                  // A cut cell keeps its whole text in the tooltip: the RFID card and the description
                  // are longer than their column, and the table never widens for them.
                  const text = cellValue(driver, c.key);
                  return (
                    <td key={c.key} title={text === '—' ? undefined : text}
                      className={`truncate px-1 py-2 align-middle leading-[15px] ${i === 0 ? 'pl-4' : ''}`}>{text}</td>
                  );
                })}
                <td className="w-9 px-3 py-2 text-center leading-[15px]">
                  <button type="button" aria-label={`${t.drivers.menu} · ${driver.name}`} aria-haspopup="menu"
                    aria-expanded={menu?.driver.id === driver.id}
                    onClick={(e) => {
                      if (menu?.driver.id === driver.id) { setMenu(null); return; }
                      const r = e.currentTarget.getBoundingClientRect();
                      setMenu({ driver, top: r.bottom + 4, left: Math.max(8, r.left) });
                    }}
                    className="inline-grid place-items-center text-[#30313d] transition hover:text-[#0aa5ca]">
                    <KebabIcon className="size-3" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {!loading && rows.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-16 text-center" data-testid="drivers-empty">
            <p className="text-[13px] font-semibold text-ink">{t.drivers.empty}</p>
            {(query !== '' || filterVehicleIds.length > 0) && (
              <button type="button" onClick={() => { setQuery(''); setFilterVehicleIds([]); setPage(1); }}
                className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-shell-2">
                {t.table.clearFilter}
              </button>
            )}
          </div>
        )}
        {failed && <p className="py-4 text-center text-[12px] font-semibold text-red-600">{t.common.error}</p>}
      </div>

      <TablePagination page={page} totalPages={pages} total={total} pageSize={prefs.pageSize as PageSize}
        onPage={setPage} onPageSize={(size) => savePrefs({ ...prefs, pageSize: size })} />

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
                {t.common.cancel}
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
