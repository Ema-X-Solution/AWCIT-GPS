'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { CloseIcon, GearIcon, MenuIcon, SearchIcon } from '@/components/ui/icons';
import { DRIVER_COLUMNS, orderColumns, type DriverColumnKey, type DriverPrefs } from '@/lib/drivers';

interface Props { open: boolean; prefs: DriverPrefs; onClose: () => void; onSave: (next: DriverPrefs) => void }

/** The settings dialog's own word for a column; the table's header uses the same strings. */
function columnLabel(t: ReturnType<typeof useT>, key: DriverColumnKey): string {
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
}

/**
 * «الاعدادات»: the gear in the table header.
 *
 * The default filter column, the sort direction, the rows per page, and which columns the table draws
 * — in the platform's order, each with its drag handle. «هوية شخصية» is in the list and starts
 * unticked, as it does there: the platform's form has no field for it, so no row has a value.
 */
export function DriverSettingsDialog({ open, prefs, onClose, onSave }: Props) {
  const t = useT();
  const [columns, setColumns] = useState<DriverColumnKey[]>(prefs.columns);
  const [filterColumn, setFilterColumn] = useState<DriverColumnKey | ''>(prefs.filterColumn);
  const [dir, setDir] = useState<'asc' | 'desc'>(prefs.dir);
  const [pageSize, setPageSize] = useState(prefs.pageSize);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setColumns(prefs.columns); setFilterColumn(prefs.filterColumn); setDir(prefs.dir); setPageSize(prefs.pageSize); setQuery('');
  }, [open, prefs]);

  if (!open) return null;

  const shown = DRIVER_COLUMNS.filter((c) => columnLabel(t, c.key).toLowerCase().includes(query.trim().toLowerCase()));
  const allTicked = DRIVER_COLUMNS.every((c) => columns.includes(c.key));
  const toggle = (key: DriverColumnKey) =>
    setColumns((c) => (c.includes(key) ? c.filter((x) => x !== key) : orderColumns([...c, key])));

  return (
    <div className="fixed inset-0 z-[2000] grid place-items-start bg-navy-950/55 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t.drivers.settingsTitle} onMouseDown={(e) => e.stopPropagation()}
        className="mx-auto mt-[28px] w-[690px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
        <div className="flex h-14 items-center gap-2 border-b border-line px-5">
          <GearIcon className="size-4 text-brand" />
          <h2 className="text-[16px] font-semibold text-ink">{t.drivers.settingsTitle}</h2>
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="ms-auto grid size-8 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-[18px]" />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          <div className="grid grid-cols-2 items-center gap-3">
            <span className="text-[12px] font-medium text-ink">{t.drivers.defaultFilterColumn}</span>
            <select value={filterColumn} onChange={(e) => setFilterColumn(e.target.value as DriverColumnKey | '')}
              aria-label={t.drivers.defaultFilterColumn}
              className="h-[30px] w-full rounded-[10px] border border-line bg-shell px-2 text-[12px] text-ink outline-none">
              <option value="">{t.drivers.choosePlaceholder}</option>
              {DRIVER_COLUMNS.map((c) => <option key={c.key} value={c.key}>{columnLabel(t, c.key)}</option>)}
            </select>
          </div>

          <div className="grid grid-cols-2 items-center gap-3">
            <span className="text-[12px] font-medium text-ink">{t.drivers.sort}</span>
            <div className="flex items-center gap-4 text-[12px] text-ink">
              <label className="flex items-center gap-1.5">
                <input type="radio" name="driver-sort" checked={dir === 'asc'} onChange={() => setDir('asc')} className="size-[14px]" />
                {t.drivers.asc}
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" name="driver-sort" checked={dir === 'desc'} onChange={() => setDir('desc')} className="size-[14px]" />
                {t.drivers.desc}
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 items-center gap-3">
            <span className="text-[12px] font-medium text-ink">{t.drivers.rowsPerPage}</span>
            <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} aria-label={t.drivers.rowsPerPage}
              className="h-[30px] w-full rounded-[10px] border border-line bg-shell px-2 text-[12px] text-ink outline-none">
              {[20, 100, 200].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>

          <div>
            <div className="mb-1 flex items-center gap-3">
              <span className="text-[12px] font-medium text-ink">{t.drivers.columns}</span>
              <div className="relative ms-auto w-[240px]">
                <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.drivers.searchColumns}
                  aria-label={t.drivers.searchColumns}
                  className="h-[30px] w-full rounded-[10px] bg-shell-2 ps-7 pe-3 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
              </div>
              <label className="flex items-center gap-1.5 text-[12px] text-ink">
                <input type="checkbox" checked={allTicked} aria-label={t.drivers.selectAll}
                  onChange={() => setColumns(allTicked ? [] : DRIVER_COLUMNS.map((c) => c.key))} className="size-[14px] rounded" />
                {t.drivers.selectAll}
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {shown.map((c) => (
                <label key={c.key} className="flex h-[34px] cursor-pointer items-center gap-2 rounded-[10px] border border-line bg-shell px-3 text-[12px] text-ink hover:bg-shell-2">
                  <input type="checkbox" checked={columns.includes(c.key)} onChange={() => toggle(c.key)} className="size-[14px] rounded" />
                  <span className="min-w-0 flex-1 truncate">{columnLabel(t, c.key)}</span>
                  <MenuIcon className="size-3 shrink-0 text-ink-dim" />
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-line px-5 py-3">
          <button type="button" onClick={onClose}
            className="h-[34px] rounded-[8px] border border-brand bg-shell px-4 text-[13px] font-semibold text-brand hover:bg-brand/10">
            {t.drivers.cancel}
          </button>
          <button type="button" data-testid="driver-settings-save"
            onClick={() => { onSave({ columns: orderColumns(columns), filterColumn, sort: prefs.sort, dir, pageSize }); onClose(); }}
            className="h-[34px] rounded-[8px] bg-brand px-4 text-[13px] font-bold text-white transition hover:bg-brand-strong">
            {t.drivers.save}
          </button>
        </div>
      </div>
    </div>
  );
}
