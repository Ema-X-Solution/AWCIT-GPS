'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { notify } from '@/components/ui/toast';
import { formatTime } from '@/lib/format';
import { EVENT_COLUMNS, eventTitle, typeLabel, type AlertEventRow, type AlertEventsPage, type EventColumn } from '@/lib/alerts';
import type { PageSize, Vehicle } from '@/lib/types';
import { ChevronIcon, CloseIcon, FilterIcon, GearIcon, SearchIcon, TrashIcon } from '@/components/ui/icons';
import { RowMenu, type MenuAction } from '@/components/ui/RowMenu';
import { TablePagination } from '@/components/ui/TablePagination';
import { useAlertsTablePrefs } from '@/lib/use-table-prefs';
import { AlertsTableSettings } from './AlertsTableSettings';

/** The api's own sort keys. A column is named for what a person reads; the query needs the key the
 *  DTO accepts, and sending the column's own name is what made the whole table fail silently. */
const SORT_KEYS: Record<EventColumn, string> = {
  time: 'occurredAt',
  device: 'device',
  alert: 'rule',
  type: 'type',
  message: 'message',
  speed: 'speed',
};

/** A cell's own class per column, so a hidden or moved column takes its look with it. */
const CELL_CLASS: Record<EventColumn, string> = {
  time: 'whitespace-nowrap px-2 py-[6px] leading-[18px] text-ink',
  device: 'px-2 py-[6px] leading-[18px] text-ink',
  alert: 'px-2 py-[6px] leading-[18px] text-ink',
  type: 'px-2 py-[6px] leading-[18px] text-ink-dim',
  message: 'px-2 py-[6px] leading-[18px] text-ink-dim',
  speed: 'px-2 py-[6px] leading-[18px] tabular-nums text-ink-dim',
};

/** The hairline under a row: light, inset, and drawn as a shadow so it costs the row no height. */
const ROW_RULE = 'shadow-[inset_0_-1px_0_#EEF2F6]';

interface Props {
  vehicles: Vehicle[];
  onBack: () => void;
  /** Opens the event's moment on the map, from the row's menu. */
  onShow: (event: AlertEventRow) => void;
}

/**
 * The events table the panel's ☰ opens: the platform's own six columns, all sortable, a checkbox per
 * row with a select-all, the two date fields and the device filter above them, and the page footer
 * under them. There is no read state and no per-type filter, because the screen we mirror has none:
 * an event is a thing that happened.
 */
export function AlertsTablePage({ vehicles, onBack, onShow }: Props) {
  const t = useT();
  const a = t.alerts.table;
  const isAdmin = tokenRole() === 'admin';
  const [rows, setRows] = useState<AlertEventRow[]>([]);
  const [total, setTotal] = useState(0);
  // The settings the gear opens: which columns show, in what order, the default sort and the page
  // size, kept in the user's profile the way the vehicles table keeps its own.
  const { prefs, ready, save } = useAlertsTablePrefs();
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize | null>(null);
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);
  const [sort, setSort] = useState<EventColumn | null>(null);
  const [dir, setDir] = useState<'asc' | 'desc' | null>(null);

  // A choice made on this screen wins; otherwise the saved preference decides.
  const sortKey = sort ?? prefs.sort;
  const dirKey = dir ?? prefs.dir;
  const size = pageSize ?? prefs.pageSize;
  const shownColumns = prefs.columns.filter((c) => (EVENT_COLUMNS as readonly string[]).includes(c));
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  // Until the saved settings arrive the table would draw the defaults and then jump; hold it.
  const busy = loading || !ready;
  // A failed read is a failure the operator can see and retry, never an empty table: a swallowed
  // error is how a rejected query looked like «no data» for a day.
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState<string[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ page: String(page), pageSize: String(size), sort: SORT_KEYS[sortKey], dir: dirKey });
      if (query.trim()) q.set('q', query.trim());
      if (from) q.set('from', from);
      if (to) q.set('to', to);
      if (vehicleIds.length) q.set('vehicles', vehicleIds.join(','));
      const data = await api<AlertEventsPage>(`/alerts/events?${q}`);
      setRows(data.rows);
      setTotal(data.total);
      setFailed(false);
    } catch {
      setRows([]);
      setTotal(0);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [page, size, sortKey, dirKey, query, from, to, vehicleIds]);

  useEffect(() => { void load(); }, [load]);

  const totalPages = Math.max(1, Math.ceil(total / size));
  const allChecked = rows.length > 0 && rows.every((r) => selected.includes(r.id));

  const sortBy = (column: EventColumn) => {
    if (column === sortKey) setDir(dirKey === 'asc' ? 'desc' : 'asc');
    else { setSort(column); setDir('asc'); }
  };

  /** One cell of a row, by the column it belongs to; the set the settings dialog turns on and off. */
  const cellOf = (event: AlertEventRow, column: EventColumn) => {
    switch (column) {
      case 'time': return formatTime(event.occurredAt, t.dateLocale);
      case 'device': return event.vehicle.name;
      case 'alert': return (
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: event.rule?.color ?? '#7d7d7d' }} />
          <span className="truncate">{eventTitle(t, event)}</span>
        </span>
      );
      case 'type': return typeLabel(t, event.type);
      case 'message': return event.message ?? '';
      case 'speed': return event.speedKmh == null ? '' : Math.round(event.speedKmh);
    }
  };

  async function removeSelected() {
    if (!pending) return;
    try {
      await api('/alerts/events', { method: 'DELETE', body: JSON.stringify({ ids: pending }) });
      setSelected((ids) => ids.filter((id) => !pending.includes(id)));
      setPending(null);
      notify.success(a.deleted);
      await load();
    } catch {
      notify.error(t.common.error);
    }
  }

  const menuFor = (event: AlertEventRow): MenuAction[] => {
    const items: MenuAction[] = [
      { key: 'show', label: t.alerts.panel.preview, icon: 'edit', onSelect: () => onShow(event) },
    ];
    // «حذف» in the row's own menu, with the red bin the platform draws: one row, one confirmation.
    if (isAdmin) items.push({ key: 'delete', label: a.deleteRow, icon: 'delete', danger: true, onSelect: () => setPending([event.id]) });
    return items;
  };

  const arrow = (column: EventColumn) => (sortKey === column ? (dirKey === 'asc' ? '▲' : '▼') : '');
  const head = (column: EventColumn) => (
    <th key={column} className="border-b border-line px-2 py-2 text-start font-medium">
      <button type="button" onClick={() => sortBy(column)} className="flex items-center gap-1">
        {a[column]}<span className="text-[9px]">{arrow(column)}</span>
      </button>
    </th>
  );

  return (
    // Above the shell's map, which sits at z-1 over the route frame: this screen is a whole page, not
    // a panel floating on the map, so without a layer of its own it would be drawn underneath it.
    <div className="relative z-[1100] flex h-full min-h-0 flex-col bg-shell">
      {/* The breadcrumb back to the map, the way the zones screen returns from its own table. */}
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-3">
        <nav className="flex min-w-0 items-center gap-1 text-[12px] text-ink-dim">
          <button type="button" onClick={onBack} className="truncate transition hover:text-brand-ink">{t.alerts.title}</button>
          <ChevronIcon className="size-3 rotate-180 rtl:rotate-0" />
          <span className="truncate text-ink">{a.list}</span>
        </nav>
      </div>

      {/* The filters: the devices, then the two dates. */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-2 py-2">
        {/* The search sits at the start edge of the filter row, the way the platform keeps it there. */}
        <div className="relative h-[32px] w-[250px] shrink-0 overflow-hidden rounded-[20px] border border-[#DDE3E8] bg-[#F3F5F7]">
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={a.search} aria-label={a.search}
            className="h-full w-full border-0 bg-[#F3F5F7] ps-[33px] pe-2 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
          <SearchIcon className="pointer-events-none absolute start-[13px] top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
        </div>
        <DeviceFilter vehicles={vehicles} value={vehicleIds} onChange={(next) => { setVehicleIds(next); setPage(1); }} />
        <DateField value={from} label={a.from} onChange={(next) => { setFrom(next); setPage(1); }} />
        <DateField value={to} label={a.to} onChange={(next) => { setTo(next); setPage(1); }} />

        <div className="ms-auto flex items-center gap-2">
          {isAdmin && (
            <button type="button" onClick={() => setPending(selected)} disabled={selected.length === 0}
              aria-label={a.deleteSelected} title={a.deleteSelected}
              className="grid h-[34px] w-[52px] place-items-center rounded-[8px] border border-danger/40 text-danger transition hover:bg-danger/5 disabled:cursor-not-allowed disabled:opacity-40">
              <TrashIcon className="size-4" />
            </button>
          )}
          <button type="button" onClick={() => setColumnsOpen(true)} aria-label={t.table.settings} title={t.table.settings}
            className="grid h-[34px] w-[34px] place-items-center rounded-[8px] border border-line text-ink-dim transition hover:bg-shell-2 hover:text-ink">
            <GearIcon className="size-4" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="text-ink-dim">
              <th className="w-10 border-b border-line px-2 py-2">
                <input type="checkbox" aria-label={a.selectAll} checked={allChecked}
                  onChange={(e) => setSelected(e.target.checked ? rows.map((r) => r.id) : [])} />
              </th>
              {shownColumns.map((column) => head(column))}
              <th className="w-10 border-b border-line px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={2 + shownColumns.length} className="px-4 py-12 text-center">
                  {failed ? (
                    <>
                      <p className="mb-2 font-medium text-danger" role="alert">{t.common.error}</p>
                      <button type="button" onClick={() => { void load(); }}
                        className="h-[30px] rounded-[8px] border border-brand px-3 text-[12px] font-semibold text-brand-ink transition hover:bg-brand-soft">
                        {t.common.retry}
                      </button>
                    </>
                  ) : (
                    <>
                      <SearchIcon className="mx-auto mb-2 size-8 text-[#C9D1DC]" />
                      <p className="text-ink-dim">{busy ? '…' : a.empty}</p>
                    </>
                  )}
                </td>
              </tr>
            )}
            {rows.map((event) => (
              <tr key={event.id} className="hover:bg-shell-2">
                <td className="px-2 py-[6px]">
                  <input type="checkbox" aria-label={eventTitle(t, event)} checked={selected.includes(event.id)}
                    onChange={() => setSelected((s) => (s.includes(event.id) ? s.filter((id) => id !== event.id) : [...s, event.id]))} />
                </td>
                {shownColumns.map((column) => (
                  <td key={column} className={`${CELL_CLASS[column]} ${ROW_RULE}`}>{cellOf(event, column)}</td>
                ))}
                <td className="px-2 py-[6px]">
                  {/* The reference keeps the row's own menu out of the way: it appears on hover, and
                      stays reachable by keyboard through focus-within. A touch screen has no hover,
                      so there it is always drawn. */}
                  <span className="row-hover-menu inline-flex">
                    <RowMenu label={t.alerts.panel.options} soonLabel={t.nav.soon} items={menuFor(event)}
                      triggerClassName="grid size-[18px] place-items-center rounded-[6px] text-ink-dim transition hover:bg-shell-3 hover:text-ink"
                      iconClassName="size-[13px]" />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <TablePagination page={page} totalPages={totalPages} total={total} pageSize={size} showJump={false}
        onPage={setPage} onPageSize={(next) => { setPageSize(next); setPage(1); save({ ...prefs, pageSize: next }); }} />

      {pending && (
        <ConfirmBulk title={a.deleteTitle} body={a.deleteBody} confirmLabel={a.confirm} cancelLabel={a.cancel}
          count={pending.length} onConfirm={removeSelected} onCancel={() => setPending(null)} />
      )}

      <AlertsTableSettings open={columnsOpen} prefs={prefs} onClose={() => setColumnsOpen(false)}
        onSave={(next) => {
          save(next);
          setSort(next.sort); setDir(next.dir); setPageSize(next.pageSize); setPage(1);
          setColumnsOpen(false);
        }} />
    </div>
  );
}

/**
 * A date filter in the platform's own shape: a compact field showing dd-mm-yyyy, the format the rest of
 * the dashboard prints, instead of the browser's own mm/dd/yyyy control, which reverses under RTL. The
 * field takes the digits in any order the operator types them and hands the api an ISO day.
 */
function DateField({ value, label, onChange }: { value: string; label: string; onChange: (iso: string) => void }) {
  // The api takes and returns a plain ISO day; the field prints it the way the rest of the dashboard
  // does, dd-mm-yyyy, without going through a Date and its timezone.
  const isoToText = (iso: string) => (iso ? iso.split('-').reverse().join('-') : '');
  const [text, setText] = useState(isoToText(value));
  const shown = isoToText(value);

  const commit = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, '');
    if (digits.length !== 8) { setText(shown); return; }
    const day = Number(digits.slice(0, 2));
    const month = Number(digits.slice(2, 4));
    const year = Number(digits.slice(4));
    const date = new Date(Date.UTC(year, month - 1, day));
    const valid = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
    if (!valid) { setText(shown); return; }
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    onChange(iso);
    setText(isoToText(iso));
  };

  return (
    <input value={text} placeholder={label} aria-label={label} dir="ltr" inputMode="numeric"
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') commit((e.target as HTMLInputElement).value); }}
      className="h-[34px] w-[130px] rounded-[8px] border border-line bg-[#F3F5F7] px-2.5 text-center text-[12px] text-ink outline-none placeholder:text-[#C5CAD3] focus:border-brand" />
  );
}

/** The device filter: «مع الأجهزة», a checklist of the fleet with select-all and a search. */
function DeviceFilter({ vehicles, value, onChange }: { vehicles: Vehicle[]; value: string[]; onChange: (next: string[]) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const shown = useMemo(
    () => vehicles.filter((v) => v.name.toLowerCase().includes(query.trim().toLowerCase())),
    [vehicles, query],
  );

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex h-[30px] items-center gap-1.5 rounded-[8px] border border-line bg-shell px-2.5 text-[12px] text-ink-dim">
        <FilterIcon className="size-3.5" />
        <span className="max-w-[140px] truncate">{value.length ? `${t.alerts.rules.withDevices} (${value.length})` : t.alerts.rules.withDevices}</span>
        <ChevronIcon className="size-3" />
      </button>
      {open && (
        <div className="absolute start-0 top-[34px] z-30 w-[240px] rounded-[10px] bg-shell p-2 shadow-lg ring-1 ring-line">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.alerts.form.search} aria-label={t.alerts.form.search}
            className="mb-1 h-[28px] w-full rounded-[6px] bg-shell-2 px-2 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
          <div className="mb-1 flex items-center gap-2 text-[11.5px] font-semibold text-brand">
            <button type="button" onClick={() => onChange([...new Set([...value, ...shown.map((v) => v.id)])])}>{t.alerts.form.selectAll}</button>
            <span className="h-3 w-px bg-line" aria-hidden />
            <button type="button" onClick={() => onChange([])}>{t.alerts.form.clearAll}</button>
          </div>
          <ul className="max-h-[200px] overflow-y-auto">
            {shown.map((v) => {
              const on = value.includes(v.id);
              return (
                <li key={v.id}>
                  <label className="flex h-[28px] cursor-pointer items-center gap-2 rounded-[6px] px-1 text-[12px] text-ink hover:bg-shell-2">
                    <input type="checkbox" checked={on} onChange={() => onChange(on ? value.filter((id) => id !== v.id) : [...value, v.id])} className="size-[14px]" />
                    <span className="truncate">{v.name}</span>
                  </label>
                </li>
              );
            })}
            {shown.length === 0 && <li className="px-1 py-2 text-[12px] text-ink-dim">{t.alerts.table.empty}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The delete question for a selection, in the platform's own two-button shape. */
function ConfirmBulk({ title, body, confirmLabel, cancelLabel, count, onConfirm, onCancel }: {
  title: string; body: string; confirmLabel: string; cancelLabel: string; count: number;
  onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[20000] grid place-items-center bg-navy-950/55 p-4" onMouseDown={onCancel}>
      <div role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-shell p-4 shadow-2xl ring-1 ring-line">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-[15px] font-bold text-ink">{title}</h2>
          <button type="button" onClick={onCancel} aria-label={cancelLabel} className="grid size-7 place-items-center rounded-lg text-ink-dim hover:bg-shell-2">
            <CloseIcon className="size-4" />
          </button>
        </div>
        <p className="text-sm text-ink">{body}</p>
        <p className="mt-1 text-[12px] text-ink-dim tabular-nums">{count}</p>
        <div className="mt-4 flex items-center gap-2">
          <button type="button" onClick={onConfirm} className="h-[34px] rounded-[8px] bg-brand px-4 text-[12px] font-bold text-white transition hover:bg-brand-strong">{confirmLabel}</button>
          <button type="button" onClick={onCancel} className="h-[34px] rounded-[8px] border border-brand px-4 text-[12px] font-bold text-brand-ink transition hover:bg-brand-soft">{cancelLabel}</button>
        </div>
      </div>
    </div>
  );
}
