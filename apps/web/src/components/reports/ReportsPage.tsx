'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { zoneDayStamp } from '@/lib/time-zone';
import { REPORT_TYPES, reportFormat, reportTypeName, reportTypeById, type ReportFormat } from '@awcit/core/browser';
import { useLang, useT } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { api } from '@/lib/api';
import { Vehicle } from '@/lib/types';
import { ChevronIcon, GearIcon, PlusIcon, RefreshIcon, SearchIcon, KebabIcon, ReportIcon } from '@/components/ui/icons';
import {
  SavedReport, deleteReportLog, deleteSavedReport, downloadReportLog, generateReport, reportLogs, savedReports, type ReportLog,
} from '@/lib/report-api';
import { ReportFormDialog } from './ReportFormDialog';
import { Check, ModalShell, Select, T, labelStyle, paletteVars } from './injaz-ui';
import { apiErrorMessage } from '@/lib/api-error';
import { vehiclesOnce } from '@/lib/use-vehicles';
import { APP_TIME_ZONE } from '@/lib/time-zone';

type Tab = 'saved' | 'logs';
type SortKey = 'name' | 'type' | 'format' | 'devices' | 'created';
type PageSize = 10 | 20 | 50 | 100 | 200;

const SIZES: PageSize[] = [10, 20, 50, 100, 200];

/** The columns of the exported-reports table, in the reference's order (right to left). */
/**
 * The five data columns take the reference's own proportions of the width left after its 36px
 * settings column: 245, 391, 112, 171 and 261 of 1180, read off its table on 2026-12-21.
 */
/**
 * A fixed table will not take a calculated width on a <col>, so the columns are measured: the table's
 * own width, less the 36px settings column, split in the reference's proportions. The measurement is
 * what keeps every column where the reference puts it at any window width.
 */
const SETTINGS_COL = 36;
const spread = (width: number, part: number, base: number) =>
  `${Math.max(24, Math.round(((width - SETTINGS_COL) * part) / base))}px`;

const COLUMNS: { key: string; sort?: SortKey; part: number }[] = [
  { key: 'name', sort: 'name', part: 245 },
  { key: 'type', sort: 'type', part: 391 },
  { key: 'format', part: 112 },
  { key: 'devices', sort: 'devices', part: 171 },
  { key: 'bounds', sort: 'created', part: 261 },
];

/**
 * The log table's five columns, in the reference's order and at its own proportions: 740, 126, 90,
 * 117 and 117 of 1190, with the same 36px settings column after them. Only the name sorts there.
 */
const LOG_BASE = 1190;

const LOG_COLUMNS: { key: 'name' | 'type' | 'format' | 'size' | 'sent'; part: number; sort?: boolean }[] = [
  { key: 'name', part: 740, sort: true },
  { key: 'type', part: 126 },
  { key: 'format', part: 90 },
  { key: 'size', part: 117 },
  { key: 'sent', part: 117 },
];

// The platform's clock: a saved report's time reads the same for everyone who opens the log.
const stamp = (iso: string) => zoneDayStamp(new Date(iso)).slice(0, 16);
const bytes = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * The reference's sort affordance: an 18px box holding a light up-and-down pair on every sortable
 * header, and, once a column is sorted, a dark 18px arrow in the direction it is sorted.
 * The reference lays that dark arrow on top of the label and makes the header unreadable; here it
 * sits beside the label instead. That is the one deliberate difference in the header.
 */
function SortMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true" style={{ flex: 'none', color: T.line }}>
      <path d="M9 3.4 12.5 7.5h-7z" />
      <path d="M9 14.6 5.5 10.5h7z" />
    </svg>
  );
}

function SortDir({ dir }: { dir: 'asc' | 'desc' }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true" style={{ flex: 'none', color: T.ink }}>
      {dir === 'asc' ? <path d="M9 4.8 12.5 9.4h-7z" /> : <path d="M9 13.2 5.5 8.6h7z" />}
    </svg>
  );
}

/** The bar the reference shows in a table cell while the rows are still loading. */
function Bar({ width }: { width: number }) {
  return <span style={{ display: 'block', width: `${width}%`, height: 12, borderRadius: 6, background: 'currentColor', opacity: 0.5 }} />;
}

/** The reference's empty table body: its search glyph over the message, both in its muted grey. */
function EmptyBody({ text }: { text: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: 16, gap: 8, color: 'var(--rp-muted)' }}>
      <SearchIcon className="size-8" />
      <span style={{ fontSize: 12 }}>{text}</span>
    </div>
  );
}

const DownloadIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 1.2v6.1M3.4 5 6 7.6 8.6 5M1.6 9.4v1.4h8.8V9.4" />
  </svg>
);

const TrashIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M1.8 3.1h8.4M4.4 3.1V1.7h3.2v1.4M2.9 3.1l.5 7.2h5.2l.5-7.2" />
  </svg>
);

/**
 * The reports screen, laid out the way the reference platform lays it out: the page title, the two
 * tabs, the toolbar with its type filter and search, the table with a settings column and a row menu,
 * and the pagination strip underneath. Every measurement here was read off the reference on
 * 2026-12-21 (page 1600x813, RTL).
 */
export function ReportsPage() {
  const t = useT();
  const { lang } = useLang();
  const { theme } = useTheme();
  const r = t.reports;

  const [tab, setTab] = useState<Tab>('saved');
  const [rows, setRows] = useState<SavedReport[]>([]);
  const [logs, setLogs] = useState<ReportLog[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [sort, setSort] = useState<SortKey>('created');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(20);
  const [hidden, setHidden] = useState<string[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SavedReport | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [columnMenu, setColumnMenu] = useState(false);
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  /** A short line shown on one log row, for a file the api no longer holds. */
  const [rowNote, setRowNote] = useState<{ id: string; text: string } | null>(null);
  // The row menu floats over the table: anchored inside the last cell it is clipped by the table's
  // own scroll box and hidden behind the rows below it.
  const [rowMenuPos, setRowMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [confirmLog, setConfirmLog] = useState<ReportLog | null>(null);
  // The log tab has one sortable column, so it carries its own direction and starts unsorted.
  const [logSort, setLogSort] = useState<'asc' | 'desc' | null>(null);
  const [logHidden, setLogHidden] = useState<string[]>([]);
  // The table's own width, measured, so its columns can be laid out in the reference's proportions.
  const tableRef = useRef<HTMLDivElement | null>(null);
  const [tableW, setTableW] = useState(0);
  useEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const read = () => setTableW(el.clientWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [saved, generated] = await Promise.all([savedReports(), reportLogs()]);
      setRows(saved);
      setLogs(generated);
    } catch {
      setError(t.common.error);
    } finally {
      setLoading(false);
    }
  }, [t.common.error]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { vehiclesOnce().then(setVehicles).catch(() => setVehicles([])); }, []);

  const vehicleName = useCallback((id: string) => vehicles.find((v) => v.id === id)?.name ?? '—', [vehicles]);
  const typeName = useCallback((id: number) => {
    const type = reportTypeById(id);
    return type ? reportTypeName(type, lang) : String(id);
  }, [lang]);

  const columns = COLUMNS.filter((c) => !hidden.includes(c.key));
  const logColumns = LOG_COLUMNS.filter((c) => !logHidden.includes(c.key));

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = rows.filter((row) => {
      if (typeFilter && String(row.typeId) !== typeFilter) return false;
      if (!needle) return true;
      return `${row.name} ${typeName(row.typeId)} ${row.format}`.toLowerCase().includes(needle);
    });
    const factor = dir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      switch (sort) {
        case 'type': return factor * typeName(a.typeId).localeCompare(typeName(b.typeId));
        case 'format': return factor * a.format.localeCompare(b.format);
        case 'devices': return factor * (a.vehicleIds.length - b.vehicleIds.length);
        case 'name': return factor * a.name.localeCompare(b.name);
        default: return factor * a.createdAt.localeCompare(b.createdAt);
      }
    });
  }, [rows, query, typeFilter, sort, dir, typeName]);

  /** The log rows, filtered the same way and sorted only by the one column the reference sorts there. */
  const logRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = logs.filter((log) => {
      if (typeFilter && String(log.typeId) !== typeFilter) return false;
      if (!needle) return true;
      return `${log.name} ${typeName(log.typeId)} ${log.format}`.toLowerCase().includes(needle);
    });
    if (!logSort) return list;
    const factor = logSort === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => factor * a.name.localeCompare(b.name));
  }, [logs, query, typeFilter, logSort, typeName]);

  const visible = tab === 'saved' ? filtered : logRows;
  const totalPages = Math.max(1, Math.ceil(visible.length / pageSize));
  // The footer names the rows on screen, the way the shared footer does: «1-20 من 73», not the page
  // size and the total with «ل» between them.
  const firstRow = visible.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRow = Math.min(page * pageSize, visible.length);
  const savedPage = filtered.slice((page - 1) * pageSize, page * pageSize);
  const logPage = logRows.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => { setPage(1); }, [query, typeFilter, sort, dir, pageSize, tab, logSort]);

  const onSort = (key?: SortKey) => {
    if (!key) return;
    setSort((current) => {
      setDir(current === key ? (dir === 'asc' ? 'desc' : 'asc') : 'asc');
      return key;
    });
  };

  const onLogSort = () => {
    setLogSort((current) => (current === 'asc' ? 'desc' : 'asc'));
  };

  /**
   * The row menu, anchored the way the reference anchors its own: below the three dots, aligned to
   * their start edge, floating over the table so no row can clip it.
   */
  const openRowMenu = (e: MouseEvent<HTMLElement>, id: string) => {
    const box = e.currentTarget.getBoundingClientRect();
    const width = 160;
    const left = lang === 'ar' ? box.left : box.right - width;
    setRowMenuPos({ left: Math.max(8, Math.min(left, window.innerWidth - width - 8)), top: box.bottom + 5 });
    setRowMenu(rowMenu === id ? null : id);
  };

  /** One row of the row menu: 34px tall, 12px label, its glyph in the reference's grey or danger red. */
  const menuItem = (key: string, label: string, glyph: ReactNode, run: () => void, danger = false, disabled = false) => (
    <button key={key} type="button" onClick={run} disabled={disabled} title={disabled ? r.logDownloadGone : undefined}
      style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: 34, paddingInline: 8, borderRadius: 10, background: 'none', border: 'none', fontSize: 12, color: disabled ? T.muted : T.menuInk, opacity: disabled ? 0.6 : 1, cursor: disabled ? 'default' : 'pointer', fontFamily: T.font }}>
      <span style={{ display: 'inline-flex', color: danger ? '#DC3545' : T.dim }}>{glyph}</span>
      {label}
    </button>
  );

  const menuPanel = (children: ReactNode) => (
    <div style={{ position: 'fixed', left: rowMenuPos.left, top: rowMenuPos.top, zIndex: 60, width: 160, background: T.menu, border: `1px solid ${T.menuLine}`, borderRadius: 10, boxShadow: '0 15px 35px rgba(60,66,87,0.2), 0 5px 15px rgba(0,0,0,0.08)', padding: 8 }}>
      {children}
    </div>
  );

  /** Download one generated file from the log, exactly as it was produced. */
  const onDownloadLog = async (log: ReportLog) => {
    setBusyId(log.id);
    setError('');
    setRowMenu(null);
    setRowNote(null);
    try {
      await downloadReportLog(log.id);
    } catch (e) {
      const status = (e as Error & { status?: number }).status;
      if (status === 404 || status === 410) {
        setRowNote({ id: log.id, text: r.logFileGone });
        setLogs((current) => current.map((x) => (x.id === log.id ? { ...x, hasFile: false } : x)));
      } else {
        setError(apiErrorMessage(e, t));
      }
    } finally {
      setBusyId(null);
    }
  };

  /** Delete one log row, after the confirmation the dialog asks for. */
  const onDeleteLog = async (log: ReportLog) => {
    setBusyId(log.id);
    setError('');
    try {
      await deleteReportLog(log.id);
      setLogs((current) => current.filter((x) => x.id !== log.id));
    } catch {
      setError(t.common.error);
    } finally {
      setBusyId(null);
      setConfirmLog(null);
      setRowMenu(null);
    }
  };

  const onGenerate = async (row: SavedReport) => {
    setBusyId(row.id);
    setError('');
    try {
      await generateReport({
        typeId: row.typeId,
        format: (reportFormat(row.format)?.key ?? 'html') as ReportFormat,
        from: row.fromAt ?? undefined,
        to: row.toAt ?? undefined,
        vehicleIds: row.vehicleIds,
        speedLimit: row.speedLimit ?? undefined,
        skipEmpty: row.skipEmpty,
        addresses: row.addresses,
        zonesInstead: row.zonesInstead,
        lang: lang === 'ar' ? 'ar' : 'en',
        tz: APP_TIME_ZONE,
        title: row.name,
        savedReportId: row.id,
      });
      setLogs(await reportLogs());
    } catch (e) {
      setError(apiErrorMessage(e, t));
    } finally {
      setBusyId(null);
      setRowMenu(null);
    }
  };

  const onDelete = async (row: SavedReport) => {
    setBusyId(row.id);
    try {
      await deleteSavedReport(row.id);
      setRows((current) => current.filter((x) => x.id !== row.id));
    } catch {
      setError(t.common.error);
    } finally {
      setBusyId(null);
      setRowMenu(null);
    }
  };

  const typeOptions = useMemo(
    () => REPORT_TYPES.map((type) => ({ key: String(type.id), label: reportTypeName(type, lang) })),
    [lang],
  );

  // The reference's rows are 31px: 8px of padding, a 15px line and 8px again. The line is pinned so
  // the row keeps that height whatever font the machine falls back to.
  const cell = { padding: '8px 4px', fontSize: 12, lineHeight: '15px', color: T.ink, whiteSpace: 'nowrap' as const, overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'start' as const };
  const headCell = { padding: '8px 4px', fontSize: 12, fontWeight: 500, color: T.ink, textAlign: 'start' as const, background: T.white, borderBottom: `1px solid ${T.line}` };

  /** The settings column at the end of both tables: the reference's gear, opening its two-item menu. */
  const configHeader = (
    <>
      <button type="button" onClick={() => setColumnMenu((v) => !v)} aria-label={r.settings}
        style={{ display: 'inline-flex', color: T.dim, background: 'none', border: 'none', padding: 0 }}>
        <GearIcon className="size-3" />
      </button>
      {columnMenu && (
        <div style={{ position: 'absolute', top: 30, insetInlineStart: 0, zIndex: 40, width: 160, background: T.white, borderRadius: 10, boxShadow: '0 15px 35px rgba(60,66,87,0.2), 0 5px 15px rgba(0,0,0,0.08)', padding: 8 }}>
          {[{ label: r.settings, run: () => setSettingsOpen(true) }, { label: r.refresh, run: () => void load() }].map((item) => (
            <button key={item.label} type="button"
              onClick={() => { setColumnMenu(false); item.run(); }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: 34, paddingInline: 8, borderRadius: 10, background: 'none', border: 'none', fontSize: 12, color: T.menuInk, fontFamily: T.font }}>
              {item.label === r.refresh
                ? <span style={{ display: 'inline-flex', color: T.dim }}><RefreshIcon className="size-3" /></span>
                : <span style={{ display: 'inline-flex', color: T.dim }}><GearIcon className="size-3" /></span>}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </>
  );

  return (
    // One scroll for the whole screen: the page itself moves, the list does not scroll inside it.
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'}
      style={{ ...paletteVars(theme), display: 'flex', height: '100%', minHeight: 0, minWidth: 0, flexDirection: 'column', overflowY: 'auto', overflowX: 'hidden', paddingBottom: 16, background: T.white, fontFamily: T.font }}>
      {/* Two states the reference draws in CSS, not inline: the row that lifts under the pointer, and
          the hide-column cross that only appears while its header is under it. */}
      <style>{`
        .rp-table tbody tr:hover td { background: var(--rp-hover); }
        .rp-th .rp-hide { opacity: 0; }
        .rp-th:hover .rp-hide, .rp-th:focus-within .rp-hide { opacity: 1; }
      `}</style>
      {/* The page title, over its own hairline. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 49, flexShrink: 0, paddingInline: 12, borderBottom: `1px solid ${T.line}` }}>
        <span style={{ display: 'inline-flex', color: T.accent }}><ReportIcon className="size-4" /></span>
        <span data-page-title style={{ flex: 1, fontSize: 16, fontWeight: 500, color: T.ink }}>{r.title}</span>
      </div>

      {/* The two tabs, on the reference's grey strip. */}
      <div style={{ display: 'flex', height: 47, flexShrink: 0, background: T.soft }}>
        {(['saved', 'logs'] as Tab[]).map((key) => {
          const active = tab === key;
          return (
            <button key={key} type="button" onClick={() => setTab(key)}
              style={{
                display: 'grid', placeItems: 'center', width: 192, height: 48, padding: '16px 2px', whiteSpace: 'nowrap',
                border: `1px solid ${T.line}`, borderInlineStart: 'none',
                background: active ? T.white : T.soft, color: active ? T.accentText : T.dim,
                fontSize: 12, fontWeight: 500, fontFamily: T.font,
              }}>
              {key === 'saved' ? r.tabSaved : r.tabLogs}
            </button>
          );
        })}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 8px 0 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* The same field the tables carry: 34px, a 10px radius, the lens at the start (the right in
              Arabic) and the text beside it. This one had the lens on the far side of the input, which
              put the search at the left of its own box while every other toolbar in the app reads right
              to left. */}
          <div className="relative h-[34px] w-[250px] shrink-0">
            <SearchIcon className="pointer-events-none absolute start-[11px] top-1/2 size-3 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={r.search} aria-label={r.search}
              className="h-[34px] w-full rounded-[10px] bg-shell-2 ps-[30px] pe-3 text-[12px] font-medium text-ink outline-none placeholder:text-muted" />
          </div>
          <Select value={typeFilter} options={typeOptions} onChange={setTypeFilter} placeholder={r.chooseType} searchable width={120} />
        </div>
        <div style={{ flex: 1 }} />
        {tab === 'saved' && (
          <button type="button" onClick={() => { setEditing(null); setFormOpen(true); }} aria-label={r.create} title={r.create}
            style={{ display: 'grid', placeItems: 'center', height: 34, padding: '0 18px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.accent, color: T.white }}>
            <PlusIcon className="size-3.5" />
          </button>
        )}
      </div>

      {error && <p style={{ padding: '8px 12px', fontSize: 12, color: '#C0392B' }}>{error}</p>}

      <div ref={tableRef} style={{ flex: '1 0 auto', marginTop: 12, minWidth: 0, paddingBottom: 44 }}>
        {tab === 'saved' ? (
          <table className="rp-table" style={{ width: tableW || '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup>
              {columns.map((column) => <col key={column.key} style={{ width: tableW ? spread(tableW, column.part, 1180) : undefined }} />)}
              <col style={{ width: SETTINGS_COL }} />
            </colgroup>
            <thead>
              <tr>
                {columns.map((column, index) => {
                  const sorted = !!column.sort && sort === column.sort;
                  return (
                    <th key={column.key} scope="col" className="rp-th"
                      style={{ ...headCell, paddingInlineStart: index === 0 ? 16 : column.sort ? 0 : 4, position: 'relative' }}>
                      <div onClick={column.sort ? () => onSort(column.sort) : undefined}
                        style={{ display: 'flex', alignItems: 'center', height: 18, gap: 4, cursor: column.sort ? 'pointer' : 'default' }}>
                        {column.sort && <SortMark />}
                        {sorted && <SortDir dir={dir} />}
                        <span style={{ fontSize: 12, fontWeight: 500, color: T.ink }}>{r.columns[column.key as keyof typeof r.columns]}</span>
                        <button type="button" className="rp-hide"
                          onClick={(e) => { e.stopPropagation(); setHidden((h) => [...h, column.key]); }}
                          aria-label={r.hideColumn} title={r.hideColumn}
                          style={{ marginInlineStart: 'auto', display: 'inline-flex', color: T.dim, background: 'none', border: 'none', padding: 0 }}>
                          <svg width="12" height="12" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><path d="m6 6 12 12M18 6 6 18" /></svg>
                        </button>
                      </div>
                    </th>
                  );
                })}
                <th scope="col" style={{ ...headCell, padding: '8px 12px', position: 'relative' }}>
                  {configHeader}
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && savedPage.length === 0 && Array.from({ length: 5 }).map((_, i) => (
                <tr key={`skeleton-${i}`}>
                  {columns.map((column) => (
                    <td key={column.key} style={{ ...cell, paddingInlineStart: column.key === 'name' ? 16 : 4, color: T.ink }}>
                      <Bar width={column.key === 'name' ? 72 : 40} />
                    </td>
                  ))}
                  <td style={{ ...cell, padding: '8px 12px' }} />
                </tr>
              ))}
              {!loading && savedPage.length === 0 && (
                <tr><td colSpan={columns.length + 1} style={{ padding: 0 }}><EmptyBody text={r.empty} /></td></tr>
              )}
              {savedPage.map((row) => (
                <tr key={row.id}>
                  {columns.map((column) => (
                    <td key={column.key} title={column.key === 'name' ? row.name : undefined}
                      style={{ ...cell, paddingInlineStart: column.key === 'name' ? 16 : 4 }}>
                      {column.key === 'name' && row.name}
                      {column.key === 'type' && typeName(row.typeId)}
                      {column.key === 'format' && (reportFormat(row.format)?.ar ?? row.format)}
                      {column.key === 'devices' && String(row.vehicleIds.length)}
                      {column.key === 'bounds' && '0'}
                    </td>
                  ))}
                  <td style={{ ...cell, padding: '8px 12px' }}>
                    <button type="button" onClick={(e) => openRowMenu(e, row.id)} aria-label={r.rowMenu}
                      style={{ display: 'inline-flex', verticalAlign: 'middle', color: T.ink, background: 'none', border: 'none', padding: 0 }}>
                      <KebabIcon className="size-3" />
                    </button>
                    {rowMenu === row.id && menuPanel(
                      menuItem('edit', r.edit, <ReportIcon className="size-3" />, () => { setEditing(row); setFormOpen(true); setRowMenu(null); }),
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="rp-table" style={{ width: tableW || '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup>
              {logColumns.map((column) => <col key={column.key} style={{ width: tableW ? spread(tableW, column.part, LOG_BASE) : undefined }} />)}
              <col style={{ width: SETTINGS_COL }} />
            </colgroup>
            <thead>
              <tr>
                {logColumns.map((column, index) => (
                  <th key={column.key} scope="col" className="rp-th"
                    style={{ ...headCell, paddingInlineStart: index === 0 ? 16 : column.sort ? 0 : 4, position: 'relative' }}>
                    <div onClick={column.sort ? onLogSort : undefined}
                      style={{ display: 'flex', alignItems: 'center', height: 18, gap: 4, cursor: column.sort ? 'pointer' : 'default' }}>
                      {column.sort && <SortMark />}
                      {column.sort && logSort && <SortDir dir={logSort} />}
                      <span style={{ fontSize: 12, fontWeight: 500, color: T.ink }}>{r.logColumns[column.key]}</span>
                      <button type="button" className="rp-hide"
                        onClick={(e) => { e.stopPropagation(); setLogHidden((h) => [...h, column.key]); }}
                        aria-label={r.hideColumn} title={r.hideColumn}
                        style={{ marginInlineStart: 'auto', display: 'inline-flex', color: T.dim, background: 'none', border: 'none', padding: 0 }}>
                        <svg width="12" height="12" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><path d="m6 6 12 12M18 6 6 18" /></svg>
                      </button>
                    </div>
                  </th>
                ))}
                <th scope="col" style={{ ...headCell, padding: '8px 12px', position: 'relative' }}>
                  {configHeader}
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && logPage.length === 0 && Array.from({ length: 5 }).map((_, i) => (
                <tr key={`log-skeleton-${i}`}>
                  {logColumns.map((column) => (
                    <td key={column.key} style={{ ...cell, paddingInlineStart: column.key === 'name' ? 16 : 4, color: T.ink }}>
                      <Bar width={column.key === 'name' ? 72 : 40} />
                    </td>
                  ))}
                  <td style={{ ...cell, padding: '8px 12px' }} />
                </tr>
              ))}
              {!loading && logPage.length === 0 && (
                <tr><td colSpan={logColumns.length + 1} style={{ padding: 0 }}><EmptyBody text={r.empty} /></td></tr>
              )}
              {logPage.map((log) => (
                <tr key={log.id}>
                  {logColumns.map((column) => (
                    <td key={column.key} title={column.key === 'name' ? log.name : undefined}
                      style={{ ...cell, paddingInlineStart: column.key === 'name' ? 16 : 4 }}>
                      {column.key === 'name' && (<>
                        {log.name}
                        {(rowNote?.id === log.id || log.hasFile === false) && (
                          <span style={{ marginInlineStart: 6, fontSize: 10, color: T.dim }}>
                            {rowNote?.id === log.id ? rowNote.text : r.logFileGone}
                          </span>
                        )}
                      </>)}
                      {column.key === 'type' && typeName(log.typeId)}
                      {column.key === 'format' && (reportFormat(log.format)?.ar ?? log.format)}
                      {column.key === 'size' && bytes(log.sizeBytes)}
                      {column.key === 'sent' && (
                        <span style={{ display: 'inline-flex', verticalAlign: 'middle', alignItems: 'center', justifyContent: 'center', height: 18, paddingInline: 6.5, borderRadius: 4, background: log.sent ? '#00AD5C' : '#C83131', color: '#FFFFFF', fontSize: 10, lineHeight: 1 }}>
                          {log.sent ? r.yes : r.no}
                        </span>
                      )}
                    </td>
                  ))}
                  <td style={{ ...cell, padding: '8px 12px' }}>
                    <button type="button" onClick={(e) => openRowMenu(e, log.id)} aria-label={r.rowMenu}
                      style={{ display: 'inline-flex', verticalAlign: 'middle', color: T.ink, background: 'none', border: 'none', padding: 0 }}>
                      <KebabIcon className="size-3" />
                    </button>
                    {rowMenu === log.id && menuPanel(<>
                      {menuItem('download', r.logDownload, <DownloadIcon />, () => void onDownloadLog(log), false, log.hasFile === false)}
                      {menuItem('delete', r.delete, <TrashIcon />, () => { setRowMenu(null); setConfirmLog(log); }, true)}
                    </>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* The pagination strip: rows per page, then the page itself. It stays at the foot of the
          report area whichever page or row count is showing, so changing page never moves it. */}
      <div data-pagination-strip style={{ position: 'sticky', bottom: 0, zIndex: 5, display: 'flex', alignItems: 'center', gap: 12, height: 39, flexShrink: 0, paddingTop: 12, paddingBottom: 6, paddingInline: 12, fontSize: 12, whiteSpace: 'nowrap', overflowX: 'auto', color: T.ink, background: theme === 'dark' ? '#0f1727' : '#FFFFFF' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>{r.rowsPerPage}</span>
          <Select value={String(pageSize)} options={SIZES.map((s) => ({ key: String(s), label: String(s) }))}
            onChange={(key) => setPageSize(Number(key) as PageSize)} placeholder="20" width={66} />
          <span>{r.rangeLabel(firstRow, lastRow, visible.length)}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} aria-label={t.common.previous}
            style={{ display: 'grid', placeItems: 'center', width: 24, height: 24, borderRadius: 8, border: 'none', background: 'none', color: T.dim, opacity: page <= 1 ? 0.4 : 1 }}>
            <ChevronIcon className="size-2 rotate-180" />
          </button>
          <span style={{ display: 'grid', placeItems: 'center', width: 24, height: 24, borderRadius: 8, border: `1px solid ${T.line}`, fontWeight: 500 }}>{page}</span>
          <button type="button" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages} aria-label={t.common.next}
            style={{ display: 'grid', placeItems: 'center', width: 24, height: 24, borderRadius: 8, border: 'none', background: 'none', color: T.dim, opacity: page >= totalPages ? 0.4 : 1 }}>
            <ChevronIcon className="size-2" />
          </button>
        </div>
      </div>

      <ReportsSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)}
        sort={sort} dir={dir} pageSize={pageSize} hidden={hidden}
        onSave={(next) => {
          setSort(next.sort); setDir(next.dir); setPageSize(next.pageSize); setHidden(next.hidden);
          setSettingsOpen(false);
        }} />

      <ReportFormDialog open={formOpen} vehicles={vehicles} initial={editing} onClose={() => setFormOpen(false)}
        onSaved={(row) => {
          setRows((current) => {
            const rest = current.filter((x) => x.id !== row.id);
            return [row, ...rest];
          });
          setFormOpen(false);
        }} />

      {/* حذف asks first: the log entry is the only record that the file was produced, so a misclick
          must not be able to remove it. */}
      <ModalShell open={!!confirmLog} title={r.confirmDeleteTitle} width={420}
        onClose={() => setConfirmLog(null)}
        footer={<>
          <button type="button" onClick={() => setConfirmLog(null)}
            style={{ height: 34, paddingInline: 18, borderRadius: 8, border: `1px solid ${T.accent}`, background: T.white, color: T.accentText, fontSize: 12, fontWeight: 500, fontFamily: T.font }}>
            {r.cancel}
          </button>
          <button type="button" onClick={() => { if (confirmLog) void onDeleteLog(confirmLog); }}
            style={{ height: 34, paddingInline: 18, borderRadius: 8, border: '1px solid #C83131', background: '#C83131', color: '#FFFFFF', fontSize: 12, fontWeight: 500, fontFamily: T.font }}>
            {r.confirmDelete}
          </button>
        </>}>
        <p style={{ padding: 16, fontSize: 12, lineHeight: 1.7, color: T.ink }}>{r.confirmDeleteBody(confirmLog?.name ?? '')}</p>
      </ModalShell>
    </div>
  );
}

/** The column/sort settings dialog, in the reference's own arrangement. */
function ReportsSettingsDialog({ open, onClose, sort, dir, pageSize, hidden, onSave }: {
  open: boolean;
  onClose: () => void;
  sort: SortKey;
  dir: 'asc' | 'desc';
  pageSize: PageSize;
  hidden: string[];
  onSave: (next: { sort: SortKey; dir: 'asc' | 'desc'; pageSize: PageSize; hidden: string[] }) => void;
}) {
  const t = useT();
  const r = t.reports;
  const [draftSort, setDraftSort] = useState(sort);
  const [draftDir, setDraftDir] = useState(dir);
  const [draftSize, setDraftSize] = useState(pageSize);
  const [draftHidden, setDraftHidden] = useState(hidden);

  useEffect(() => {
    if (!open) return;
    setDraftSort(sort); setDraftDir(dir); setDraftSize(pageSize); setDraftHidden(hidden);
  }, [open, sort, dir, pageSize, hidden]);

  const all = [
    ...COLUMNS.map((c) => ({ key: c.key, label: r.columns[c.key as keyof typeof r.columns] })),
    { key: 'table', label: 'جدول' },
    { key: 'daily', label: 'يوميا' },
    { key: 'weekly', label: 'أسبوعيا' },
    { key: 'monthly', label: 'شهريا' },
    { key: 'metas', label: 'ميتاس' },
  ];

  return (
    <ModalShell open={open} title={r.settings} width={696} onClose={onClose}
      icon={<span style={{ display: 'inline-flex', color: T.accent }}><GearIcon className="size-4" /></span>}
      footer={
        <>
          <div style={{ flex: 1 }} />
          <button type="button" onClick={onClose}
            style={{ height: 34, padding: '0 18px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.white, color: T.accent, fontSize: 14, fontWeight: 500, fontFamily: T.font }}>
            {t.reports.form.cancel}
          </button>
          <button type="button" onClick={() => onSave({ sort: draftSort, dir: draftDir, pageSize: draftSize, hidden: draftHidden })}
            style={{ height: 34, padding: '0 18px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.accent, color: T.white, fontSize: 14, fontWeight: 500, fontFamily: T.font }}>
            {t.common.save}
          </button>
        </>
      }>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '16px 24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ ...labelStyle, flex: 1 }}>{r.defaultSort}</span>
          <Select value={draftSort} options={COLUMNS.filter((c) => c.sort).map((c) => ({ key: c.sort as string, label: r.columns[c.key as keyof typeof r.columns] }))}
            onChange={(key) => setDraftSort(key as SortKey)} placeholder="" width={290} />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: T.ink }}>
            <input type="radio" name="sort-dir" checked={draftDir === 'asc'} onChange={() => setDraftDir('asc')} style={{ accentColor: T.accent }} />
            {r.asc}
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: T.ink }}>
            <input type="radio" name="sort-dir" checked={draftDir === 'desc'} onChange={() => setDraftDir('desc')} style={{ accentColor: T.accent }} />
            {r.desc}
          </label>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ ...labelStyle, flex: 1 }}>{r.rowsPerPage}</span>
          <Select value={String(draftSize)} options={SIZES.map((s) => ({ key: String(s), label: String(s) }))}
            onChange={(key) => setDraftSize(Number(key) as PageSize)} placeholder="20" width={290} />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ ...labelStyle, flex: 1 }}>{r.columnsTitle}</span>
          <Check checked={draftHidden.length === 0} onChange={(on) => setDraftHidden(on ? [] : all.map((c) => c.key))} label={r.selectAll} />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          {all.map((column) => {
            const visible = !draftHidden.includes(column.key);
            return (
              <label key={column.key} style={{
                display: 'flex', alignItems: 'center', gap: 8, height: 34, paddingInline: 12, borderRadius: 10,
                border: `1px solid ${T.line}`, fontSize: 12, color: T.ink, cursor: 'pointer',
              }}>
                <input type="checkbox" checked={visible} style={{ accentColor: T.accent, margin: 0 }}
                  onChange={(e) => setDraftHidden((h) => (e.target.checked ? h.filter((k) => k !== column.key) : [...h, column.key]))} />
                <span style={{ flex: 1 }}>{column.label}</span>
                <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 2, color: T.line }}>
                  <svg width="10" height="2" viewBox="0 0 10 2" fill="currentColor"><rect width="10" height="2" rx="1" /></svg>
                  <svg width="10" height="2" viewBox="0 0 10 2" fill="currentColor"><rect width="10" height="2" rx="1" /></svg>
                  <svg width="10" height="2" viewBox="0 0 10 2" fill="currentColor"><rect width="10" height="2" rx="1" /></svg>
                </span>
              </label>
            );
          })}
        </div>
      </div>
    </ModalShell>
  );
}
