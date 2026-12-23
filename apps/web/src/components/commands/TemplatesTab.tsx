'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { PageSize } from '@/lib/types';
import { CommandDevice, GprsTemplate } from '@/lib/commands';
import { ModalShell, T } from '@/components/reports/injaz-ui';
import { CheckIcon, ChevronIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
import { TablePagination } from '@/components/ui/TablePagination';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { TemplateDialog } from './TemplateDialog';

/**
 * «قوالب جي بي آر إس»: the saved command texts, in the reference's own table.
 *
 * Two columns, as the reference has them - the title and what it is for - a + on the start side and a
 * search on the other, and the gear at the end of the header. A template is picked from here when a
 * command is sent; nothing on this tab reaches a device.
 */
export function TemplatesTab({ devices }: { devices: CommandDevice[] }) {
  const t = useT();
  const c = t.commands;
  const [rows, setRows] = useState<GprsTemplate[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(20);
  const [sort, setSort] = useState<{ key: 'title' | 'scope'; dir: 'asc' | 'desc' }>({ key: 'title', dir: 'asc' });
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<{ template: GprsTemplate | null } | null>(null);
  const [deleting, setDeleting] = useState<GprsTemplate | null>(null);
  const [menu, setMenu] = useState<{ id: string; top: number; left: number } | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [gear, setGear] = useState(false);
  const gearBox = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const answer = await api<{ rows: GprsTemplate[]; total: number }>(
        `/commands/templates?limit=${pageSize}&offset=${(page - 1) * pageSize}&sort=${sort.key}&dir=${sort.dir}&q=${encodeURIComponent(query.trim())}`,
      );
      setRows(answer.rows ?? []);
      setTotal(answer.total ?? 0);
    } catch {
      setRows([]);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, sort.key, sort.dir, query]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!gear) return;
    const onDown = (e: MouseEvent) => { if (!gearBox.current?.contains(e.target as Node)) setGear(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [gear]);

  const order = (key: 'title' | 'scope') => setSort((prev) => prev.key === key
    ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: 'asc' });

  const columns: { key: 'title' | 'scope'; label: string }[] = [
    { key: 'title', label: c.templateTitleColumn },
    { key: 'scope', label: c.templateScopeColumn },
  ].filter((col) => !hidden.includes(col.key)) as { key: 'title' | 'scope'; label: string }[];

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <>
      {/* The toolbar, as the owner corrected it against the reference: the search on the reading edge
          (right in Arabic, left in English) and the + at the other end. Logical properties do the swap
          with the language. */}
      <div className="flex flex-wrap items-center gap-2 px-3 pb-3 pt-3">
        <div className="relative h-[32px] w-[250px] shrink-0 max-sm:w-full">
          <SearchIcon className="pointer-events-none absolute end-2 top-1/2 size-3 -translate-y-1/2 text-muted" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={c.search}
            aria-label={c.search} data-testid="template-search"
            className="h-[32px] w-full rounded-[20px] border border-line bg-shell-2 ps-3 pe-8 text-[12px] font-medium text-ink outline-none placeholder:text-muted" />
        </div>
        <button type="button" onClick={() => setEditing({ template: null })} aria-label={c.templateNew} title={c.templateNew}
          data-testid="template-add"
          className="ms-auto grid h-[34px] w-[52px] place-items-center rounded-lg border border-[#0aa5ca] bg-[#0aa5ca] text-white transition hover:bg-[#0a94b8]">
          <PlusIcon className="size-[14px]" />
        </button>
      </div>

      <div className="min-w-0 flex-1 overflow-auto">
        {failed && <p role="alert" className="px-3 py-2 text-[12px] text-[#DF1B41]">{t.common.error}</p>}
        <table className="w-full border-collapse border-b border-line text-[12px] text-ink">
          <thead className="sticky top-0 z-10">
            <tr>
              {columns.map((col, index) => (
                <th key={col.key} className={`h-[35px] whitespace-nowrap border-b border-line bg-shell py-2 text-start text-[12px] font-medium ${index === 0 ? 'ps-4 pe-1' : 'ps-1 pe-1'}`}>
                  <button type="button" onClick={() => order(col.key)} data-testid={`template-sort-${col.key}`}
                    className={`inline-flex items-center gap-1 ${sort.key === col.key ? 'text-brand' : 'text-ink'}`}>
                    <span className="inline-flex flex-col leading-none text-[8px]">
                      <span style={{ opacity: sort.key === col.key && sort.dir === 'asc' ? 1 : 0.35 }}>▲</span>
                      <span style={{ opacity: sort.key === col.key && sort.dir === 'desc' ? 1 : 0.35, marginTop: -2 }}>▼</span>
                    </span>
                    {col.label}
                  </button>
                </th>
              ))}
              <th className="h-[35px] w-9 border-b border-line bg-shell px-3">
                <div ref={gearBox} className="relative">
                  <button type="button" onClick={() => setGear((g) => !g)} aria-label={c.columns} title={c.columns}
                    data-testid="template-columns"
                    className="grid size-6 place-items-center rounded text-ink-dim hover:bg-shell-2 hover:text-ink">
                    <svg viewBox="0 0 24 24" className="size-[13px]" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <circle cx="12" cy="12" r="3" />
                      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.5-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4.6 2 2 0 1 1 14 4.6a1.7 1.7 0 0 0 2.9 1.5l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4Z" />
                    </svg>
                  </button>
                  {gear && (
                    <div role="menu" data-testid="template-columns-menu"
                      className="absolute end-0 top-[30px] z-30 w-[180px] rounded-[10px] bg-shell p-1.5 text-start shadow-[0_10px_30px_rgba(10,21,48,0.18)] ring-1 ring-line">
                      <p className="px-2 pb-1 pt-0.5 text-[11px] font-medium text-ink-dim">{c.columns}</p>
                      {[{ key: 'title' as const, label: c.templateTitleColumn }, { key: 'scope' as const, label: c.templateScopeColumn }].map((col) => {
                        const on = !hidden.includes(col.key);
                        return (
                          <button key={col.key} type="button" role="menuitemcheckbox" aria-checked={on}
                            onClick={() => setHidden((prev) => on ? [...prev, col.key] : prev.filter((k) => k !== col.key))}
                            className="flex h-[28px] w-full items-center gap-2 rounded-[6px] px-2 text-[12px] text-ink hover:bg-shell-2">
                            <span className={`grid size-[13px] shrink-0 place-items-center rounded-[3px] border ${on ? 'border-brand bg-brand text-white' : 'border-line'}`}>
                              {on && <CheckIcon className="size-[9px]" />}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-start">{col.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </th>
              <th className="h-[35px] w-10 border-b border-line bg-shell" />
            </tr>
          </thead>
          <tbody>
            {loading && <TableSkeleton columns={columns.length + 2} rows={6} rowHeight={30} trailing={false} />}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + 2} className="py-14">
                  {/* The reference's empty state: a lens and one line. */}
                  <div className="flex flex-col items-center gap-2 text-[#AAB3C0]" data-testid="template-empty">
                    <SearchIcon className="size-8" />
                    <span className="text-[12px]">{c.emptyData}</span>
                  </div>
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.id} className="h-[30px] hover:bg-shell-2" data-testid="template-row">
                {columns.map((col, index) => (
                  <td key={col.key} className={`whitespace-nowrap pe-1 ${index === 0 ? 'ps-4' : 'ps-1'}`}>
                    {col.key === 'title'
                      ? (row.title?.trim() || row.message.split('\n')[0])
                      : (row.scope === 'all' ? c.scopeAll : `${c.scopeDevices} (${row.deviceIds.length})`)}
                  </td>
                ))}
                <td />
                <td className="px-1">
                  <button type="button" aria-label={c.rowActions} title={c.rowActions}
                    data-testid={`template-menu-${row.id}`}
                    onClick={(e) => {
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      setMenu(menu?.id === row.id ? null : { id: row.id, top: rect.bottom + 4, left: rect.left - 120 });
                    }}
                    className="grid size-6 place-items-center rounded text-ink-dim hover:bg-shell-2 hover:text-ink">⋮</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {menu && (
        <div className="fixed z-[3000] flex w-[140px] flex-col rounded-[10px] bg-shell p-1 shadow-[0_15px_35px_rgba(60,66,87,0.2)] ring-1 ring-line"
          style={{ top: menu.top, left: menu.left }}>
          <button type="button" data-testid="template-edit"
            onClick={() => { const row = rows.find((r) => r.id === menu.id); setMenu(null); if (row) setEditing({ template: row }); }}
            className="flex h-[32px] items-center rounded-lg px-2 text-start text-[12px] text-ink hover:bg-shell-2">{c.edit}</button>
          <button type="button" data-testid="template-delete"
            onClick={() => { const row = rows.find((r) => r.id === menu.id); setMenu(null); setDeleting(row ?? null); }}
            className="flex h-[32px] items-center rounded-lg px-2 text-start text-[12px] text-[#DF1B41] hover:bg-shell-2">{c.delete}</button>
        </div>
      )}

      <TablePagination page={page} totalPages={totalPages} total={total} pageSize={pageSize}
        sizes={[10, 20, 50, 100, 200]}
        onPage={setPage} onPageSize={(size) => { setPageSize(size); setPage(1); }} />

      <TemplateDialog open={editing !== null} template={editing?.template ?? null} devices={devices}
        onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); void load(); }} />

      {/* Deleting a template is not undoable, so it is confirmed with the title it removes. */}
      <ModalShell open={deleting !== null} title={c.delete} width={420} onClose={() => setDeleting(null)}
        footer={(
          <>
            <button type="button" onClick={() => setDeleting(null)}
              style={{ height: 34, padding: '0 18px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.white, color: T.accent, fontSize: 14 }}>
              {c.cancel}
            </button>
            <button type="button" data-testid="template-delete-confirm"
              onClick={() => { const row = deleting; setDeleting(null); if (row) void api(`/commands/templates/${row.id}`, { method: 'DELETE' }).then(() => load()); }}
              style={{ height: 34, padding: '0 18px', borderRadius: 8, background: '#DF1B41', color: '#fff', fontSize: 14, fontWeight: 500 }}>
              {c.delete}
            </button>
          </>
        )}>
        <p style={{ padding: 16, fontSize: 12.5, color: T.ink }}>
          {c.deleteConfirm} {deleting?.title?.trim() || deleting?.message.split('\n')[0]}
        </p>
      </ModalShell>
    </>
  );
}
