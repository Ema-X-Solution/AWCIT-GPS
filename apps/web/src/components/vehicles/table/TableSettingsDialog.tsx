'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { Modal } from '@/components/ui/Modal';
import { SearchIcon } from '@/components/ui/icons';
import type { PageSize, TableSortKey, VehiclesTablePrefs } from '@/lib/types';
import { TABLE_COLUMNS } from './vehicleColumns';

interface Props {
  open: boolean;
  prefs: VehiclesTablePrefs;
  onClose: () => void;
  onSave: (next: VehiclesTablePrefs) => void;
}

const SIZES: PageSize[] = [20, 100, 200];
const select = 'h-9 rounded-lg bg-shell-2 px-2 text-[12.5px] text-ink outline-none ring-1 ring-transparent focus:bg-shell focus:ring-brand';

/**
 * The table settings, the way the platform's dialog has them: the default sort column, its
 * direction, the rows per page, and the column chooser with search and select all.
 */
export function TableSettingsDialog({ open, prefs, onClose, onSave }: Props) {
  const t = useT();
  const [draft, setDraft] = useState(prefs);
  const [query, setQuery] = useState('');

  useEffect(() => { if (open) { setDraft(prefs); setQuery(''); } }, [open, prefs]);

  const label = (key: string) => t.table.col[key as keyof typeof t.table.col] ?? key;
  const shown = TABLE_COLUMNS.filter((c) => label(c.key).toLowerCase().includes(query.trim().toLowerCase()));
  const allShown = shown.length > 0 && shown.every((c) => draft.columns.includes(c.key));
  const toggle = (key: string) => setDraft((d) => ({
    ...d, columns: d.columns.includes(key) ? d.columns.filter((k) => k !== key) : [...d.columns, key],
  }));

  return (
    <Modal open={open} onClose={onClose} title={t.table.settings} closeLabel={t.common.close} width="max-w-2xl">
      <div className="space-y-3 p-4">
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-[11.5px] text-ink-dim">
            {t.table.defaultSort}
            <select value={draft.sort} onChange={(e) => setDraft({ ...draft, sort: e.target.value as TableSortKey })} className={select}>
              {TABLE_COLUMNS.filter((c) => c.sort).map((c) => <option key={c.key} value={c.sort}>{label(c.key)}</option>)}
            </select>
          </label>
          <div className="flex flex-col gap-1 text-[11.5px] text-ink-dim">
            {t.table.direction}
            <div className="flex h-9 items-center gap-4">
              {(['asc', 'desc'] as const).map((dir) => (
                <label key={dir} className="flex cursor-pointer items-center gap-1.5 text-[12.5px] text-ink">
                  <input type="radio" name="table-direction" checked={draft.dir === dir}
                    onChange={() => setDraft({ ...draft, dir })} className="size-[15px]" />
                  {dir === 'asc' ? t.table.asc : t.table.desc}
                </label>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-1 text-[11.5px] text-ink-dim">
            {t.table.pageSize}
            <select value={draft.pageSize} onChange={(e) => setDraft({ ...draft, pageSize: Number(e.target.value) as PageSize })} className={select}>
              {SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        </div>

        <div className="border-t border-line pt-3">
          <div className="mb-2 flex items-center gap-2">
            <span className="text-[12.5px] font-semibold text-ink">{t.table.columns}</span>
            <div className="relative ms-auto w-48 min-w-0">
              <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.table.searchColumns}
                className="h-8 w-full rounded-lg bg-shell-2 ps-3 pe-8 text-[12px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand" />
            </div>
            <button type="button" onClick={() => setDraft({
              ...draft,
              columns: allShown
                ? draft.columns.filter((k) => !shown.some((c) => c.key === k))
                : [...new Set([...draft.columns, ...shown.map((c) => c.key)])],
            })} className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-[11.5px] font-semibold text-ink hover:bg-shell-2">
              {t.table.selectAll}
            </button>
          </div>
          <div className="grid max-h-[40vh] grid-cols-2 gap-2 overflow-y-auto p-0.5 sm:grid-cols-3">
            {shown.map((column) => (
              <label key={column.key} className="flex cursor-pointer items-center gap-1.5 rounded-[10px] border border-line px-2 py-1.5 text-[12px] text-ink hover:bg-shell-2">
                <span className="min-w-0 flex-1 truncate">{label(column.key)}</span>
                <input type="checkbox" checked={draft.columns.includes(column.key)} onChange={() => toggle(column.key)} className="size-[14px] rounded" />
                <span aria-hidden className={`text-[10px] ${column.sort ? 'text-ink-dim' : 'opacity-0'}`}>⇅</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-line pt-3">
          <button type="button" onClick={onClose}
            className="rounded-[8px] border border-line bg-shell px-[18px] py-2 text-[13px] font-semibold text-ink hover:bg-shell-2">
            {t.common.cancel}
          </button>
          <button type="button" disabled={draft.columns.length === 0} onClick={() => onSave(draft)}
            className="rounded-[8px] bg-brand px-[18px] py-2 text-[13px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-40">
            {t.common.save}
          </button>
        </div>
      </div>
    </Modal>
  );
}
