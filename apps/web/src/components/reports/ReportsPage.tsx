'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { REPORT_TYPES, reportFormat, reportTypeName, reportTypeById, type ReportFormat } from '@awcit/core/browser';
import { useLang, useT } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { api } from '@/lib/api';
import { Vehicle } from '@/lib/types';
import { ChevronIcon, GearIcon, PlusIcon, RefreshIcon, SearchIcon, KebabIcon, ReportIcon } from '@/components/ui/icons';
import {
  SavedReport, deleteSavedReport, generateReport, reportLogs, savedReports, type ReportLog,
} from '@/lib/report-api';
import { ReportFormDialog } from './ReportFormDialog';
import { Check, ModalShell, Select, T, labelStyle, paletteVars } from './injaz-ui';

type Tab = 'saved' | 'logs';
type SortKey = 'name' | 'type' | 'format' | 'devices' | 'created';
type PageSize = 10 | 20 | 50 | 100 | 200;

const SIZES: PageSize[] = [10, 20, 50, 100, 200];

/** The columns of the exported-reports table, in the reference's order (right to left). */
const COLUMNS: { key: string; sort?: SortKey; width: string }[] = [
  { key: 'name', sort: 'name', width: '17.8%' },
  { key: 'type', sort: 'type', width: '34.6%' },
  { key: 'format', width: '9%' },
  { key: 'devices', sort: 'devices', width: '13.7%' },
  { key: 'bounds', sort: 'created', width: '22.6%' },
];

const stamp = (iso: string) => new Date(iso).toLocaleString('sv-SE').slice(0, 16);
const bytes = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** The sort chevrons the reference draws after a sortable header. */
function SortMark() {
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', gap: 1, color: T.line, marginInlineStart: 4 }}>
      <svg width="8" height="5" viewBox="0 0 8 5" fill="currentColor"><path d="M4 0 8 5H0z" /></svg>
      <svg width="8" height="5" viewBox="0 0 8 5" fill="currentColor"><path d="M4 5 0 0h8z" /></svg>
    </span>
  );
}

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
  // The row menu floats over the table: anchored inside the last cell it is clipped by the table's
  // own scroll box and hidden behind the rows below it.
  const [rowMenuPos, setRowMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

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
  useEffect(() => { api<Vehicle[]>('/vehicles').then(setVehicles).catch(() => setVehicles([])); }, []);

  const vehicleName = useCallback((id: string) => vehicles.find((v) => v.id === id)?.name ?? '—', [vehicles]);
  const typeName = useCallback((id: number) => {
    const type = reportTypeById(id);
    return type ? reportTypeName(type, lang) : String(id);
  }, [lang]);

  const columns = COLUMNS.filter((c) => !hidden.includes(c.key));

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

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => { setPage(1); }, [query, typeFilter, sort, dir, pageSize, tab]);

  const onSort = (key?: SortKey) => {
    if (!key) return;
    setSort((current) => {
      setDir(current === key ? (dir === 'asc' ? 'desc' : 'asc') : 'asc');
      return key;
    });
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
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        title: row.name,
        savedReportId: row.id,
      });
      setLogs(await reportLogs());
    } catch (e) {
      setError(e instanceof Error ? e.message : t.common.error);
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

  const cell = { padding: '8px 4px', fontSize: 12, color: T.ink, whiteSpace: 'nowrap' as const, overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'start' as const };
  const headCell = { padding: '8px 4px', fontSize: 12, fontWeight: 500, color: T.ink, textAlign: 'start' as const, background: T.white, borderBottom: `1px solid ${T.line}` };

  return (
    // One scroll for the whole screen: the page itself moves, the list does not scroll inside it.
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'}
      style={{ ...paletteVars(theme), display: 'flex', height: '100%', minHeight: 0, flexDirection: 'column', overflowY: 'auto', paddingBottom: 16, background: T.white, fontFamily: T.font }}>
      {/* The page title, over its own hairline. */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 49, paddingInline: 12, borderBottom: `1px solid ${T.line}` }}>
        <span style={{ display: 'inline-flex', color: T.accent }}><ReportIcon className="size-4" /></span>
        <span style={{ flex: 1, fontSize: 13, fontWeight: 500, color: T.ink }}>{r.title}</span>
      </div>

      {/* The two tabs, on the reference's grey strip. */}
      <div style={{ display: 'flex', height: 47, background: T.soft }}>
        {(['saved', 'logs'] as Tab[]).map((key) => {
          const active = tab === key;
          return (
            <button key={key} type="button" onClick={() => setTab(key)}
              style={{
                display: 'grid', placeItems: 'center', width: 192, height: 48, padding: '16px 2px',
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 32, width: 250, borderRadius: 20, border: `1px solid ${T.line}`, background: T.field, paddingInline: 12 }}>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={r.search} aria-label={r.search}
              style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'transparent', fontSize: 12, fontWeight: 500, color: T.ink }} />
            <span style={{ display: 'inline-flex', color: T.dim }}><SearchIcon className="size-3.5" /></span>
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

      <div style={{ flex: '1 0 auto', marginTop: 12 }}>
        {tab === 'saved' ? (
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup>
              {columns.map((column) => <col key={column.key} style={{ width: column.width }} />)}
              <col style={{ width: 36 }} />
            </colgroup>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column.key} scope="col" style={headCell}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, paddingInlineStart: column.key === 'name' ? 12 : 0 }}>
                      <button type="button" onClick={() => onSort(column.sort)}
                        style={{ fontSize: 12, fontWeight: 500, color: T.ink, background: 'none', border: 'none', padding: 0, fontFamily: T.font }}>
                        {r.columns[column.key as keyof typeof r.columns]}
                      </button>
                      {column.sort && <SortMark />}
                      <button type="button" onClick={() => setHidden((h) => [...h, column.key])}
                        aria-label={r.hideColumn} title={r.hideColumn}
                        style={{ marginInlineStart: 'auto', display: 'inline-flex', color: T.dim, background: 'none', border: 'none', padding: 0 }}>
                        <svg width="12" height="12" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><path d="m6 6 12 12M18 6 6 18" /></svg>
                      </button>
                    </div>
                  </th>
                ))}
                <th scope="col" style={{ ...headCell, padding: '8px 12px', position: 'relative' }}>
                  <button type="button" onClick={() => setColumnMenu((v) => !v)} aria-label={r.settings}
                    style={{ display: 'inline-flex', color: T.dim, background: 'none', border: 'none', padding: 0 }}>
                    <GearIcon className="size-3" />
                  </button>
                  {columnMenu && (
                    <div style={{ position: 'absolute', top: 30, insetInlineStart: 0, zIndex: 40, width: 160, background: T.white, borderRadius: 10, boxShadow: '0 5px 18px rgba(0,0,0,0.18)', padding: 4 }}>
                      {[{ label: r.settings, run: () => setSettingsOpen(true) }, { label: r.refresh, run: () => void load() }].map((item) => (
                        <button key={item.label} type="button"
                          onClick={() => { setColumnMenu(false); item.run(); }}
                          style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: 34, paddingInline: 8, borderRadius: 8, background: 'none', border: 'none', fontSize: 12, color: T.ink, fontFamily: T.font }}>
                          {item.label === r.refresh
                            ? <span style={{ display: 'inline-flex', color: T.dim }}><RefreshIcon className="size-3" /></span>
                            : <span style={{ display: 'inline-flex', color: T.dim }}><GearIcon className="size-3" /></span>}
                          {item.label}
                        </button>
                      ))}
                    </div>
                  )}
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && pageRows.length === 0 && (
                <tr><td colSpan={columns.length + 1} style={{ ...cell, textAlign: 'center', padding: 40, color: T.dim }}>{t.common.loading}</td></tr>
              )}
              {!loading && pageRows.length === 0 && (
                <tr><td colSpan={columns.length + 1} style={{ ...cell, textAlign: 'center', padding: 64, color: T.dim }}>{r.empty}</td></tr>
              )}
              {pageRows.map((row) => (
                <tr key={row.id}>
                  {columns.map((column) => (
                    <td key={column.key} style={{ ...cell, paddingInlineStart: column.key === 'name' ? 16 : 4 }}>
                      {column.key === 'name' && row.name}
                      {column.key === 'type' && typeName(row.typeId)}
                      {column.key === 'format' && (reportFormat(row.format)?.ar ?? row.format)}
                      {column.key === 'devices' && String(row.vehicleIds.length)}
                      {column.key === 'bounds' && '0'}
                    </td>
                  ))}
                  <td style={{ ...cell, padding: '8px 12px', position: 'relative' }}>
                    <button type="button" onClick={(e) => {
                      const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      const width = 160;
                      const left = lang === 'ar' ? box.left : box.right - width;
                      setRowMenuPos({ left: Math.max(8, Math.min(left, window.innerWidth - width - 8)), top: box.bottom + 2 });
                      setRowMenu(rowMenu === row.id ? null : row.id);
                    }} aria-label={r.rowMenu}
                      style={{ display: 'inline-flex', color: T.ink, background: 'none', border: 'none', padding: 0 }}>
                      <KebabIcon className="size-3" />
                    </button>
                    {rowMenu === row.id && (
                      <div style={{ position: 'fixed', left: rowMenuPos.left, top: rowMenuPos.top, zIndex: 60, width: 160, background: T.white, borderRadius: 10, boxShadow: '0 5px 18px rgba(0,0,0,0.18)', padding: 4 }}>
                        <button type="button" onClick={() => { setEditing(row); setFormOpen(true); setRowMenu(null); }}
                          style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', height: 34, paddingInline: 8, borderRadius: 8, background: 'none', border: 'none', fontSize: 12, color: T.ink, fontFamily: T.font }}>
                          <span style={{ display: 'inline-flex', color: T.dim }}><ReportIcon className="size-3" /></span>
                          {r.edit}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
            <colgroup>
              <col style={{ width: '30%' }} /><col style={{ width: '30%' }} /><col style={{ width: '12%' }} />
              <col style={{ width: '12%' }} /><col style={{ width: '12%' }} /><col style={{ width: 36 }} />
            </colgroup>
            <thead>
              <tr>
                {[r.logColumns.name, r.logColumns.type, r.logColumns.format, r.logColumns.size, r.logColumns.sent].map((label, index) => (
                  <th key={label} scope="col" style={headCell}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, paddingInlineStart: index === 0 ? 12 : 0 }}>
                      {label}{index === 0 && <SortMark />}
                    </div>
                  </th>
                ))}
                <th scope="col" style={{ ...headCell, padding: '8px 12px' }} />
              </tr>
            </thead>
            <tbody>
              {!loading && logs.length === 0 && (
                <tr><td colSpan={6} style={{ ...cell, textAlign: 'center', padding: 64, color: T.dim }}>{r.empty}</td></tr>
              )}
              {logs.map((log) => (
                <tr key={log.id}>
                  <td style={{ ...cell, paddingInlineStart: 16 }}>{log.name}</td>
                  <td style={cell}>{typeName(log.typeId)}</td>
                  <td style={cell}>{reportFormat(log.format)?.ar ?? log.format}</td>
                  <td style={cell}>{bytes(log.sizeBytes)}</td>
                  <td style={cell}>{log.sent ? r.yes : r.no}</td>
                  <td style={{ ...cell, padding: '8px 12px' }} />
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* The pagination strip: rows per page, then the page itself. It stays at the foot of the
          report area whichever page or row count is showing, so changing page never moves it. */}
      <div style={{ position: 'sticky', bottom: 0, zIndex: 5, display: 'flex', alignItems: 'center', gap: 12, height: 27, paddingBlock: 6, marginTop: 12, paddingInline: 12, fontSize: 12, color: T.ink, background: T.white }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>{r.rowsPerPage}</span>
          <Select value={String(pageSize)} options={SIZES.map((s) => ({ key: String(s), label: String(s) }))}
            onChange={(key) => setPageSize(Number(key) as PageSize)} placeholder="20" width={66} />
          <span>{r.ofLabel}</span>
          <span>{filtered.length}</span>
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
