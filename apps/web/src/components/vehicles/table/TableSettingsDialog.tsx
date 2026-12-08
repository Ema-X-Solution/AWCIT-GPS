'use client';
import { useEffect, useState } from 'react';
import { useLang, useT } from '@/lib/i18n';
import { CloseIcon, GearIcon, SearchIcon } from '@/components/ui/icons';
import type { PageSize, TableSortKey, VehiclesTablePrefs } from '@/lib/types';
import { COLUMN_KEYS, TABLE_COLUMNS, columnLabel, visibleColumns } from './vehicleColumns';

interface Props {
  open: boolean;
  prefs: VehiclesTablePrefs;
  onClose: () => void;
  onSave: (next: VehiclesTablePrefs) => void;
}

const SIZES: PageSize[] = [20, 100, 200];
const ACCENT = '#0AA5CA';
const HAIRLINE = '#DDE3E8';
const field = 'h-[34px] w-full rounded-[8px] bg-[#F3F5F7] px-2.5 text-[12px] text-ink outline-none';

/**
 * The table settings, to the platform's own numbers: a 690px panel with no dim behind it, the
 * default sort column with its two radios, the rows per page, and the forty columns as bordered
 * chips carrying a checkbox, the name and a drag handle, so the order is dragged rather than
 * typed. A column the api does not fill stays in the list, disabled, instead of being shown blank.
 */
export function TableSettingsDialog({ open, prefs, onClose, onSave }: Props) {
  const t = useT();
  const { lang } = useLang();
  const [draft, setDraft] = useState(prefs);
  /** Every column in the order it is drawn in: the platform's order until someone drags one. */
  const [order, setOrder] = useState<string[]>(COLUMN_KEYS);
  const [query, setQuery] = useState('');
  const [dragKey, setDragKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const selected = visibleColumns(prefs.columns).map((c) => c.key);
    // The chosen columns keep their saved relative order, sitting in the platform's own slots.
    let i = 0;
    setOrder(COLUMN_KEYS.map((k) => (selected.includes(k) ? selected[i++] : k)));
    setDraft({ ...prefs, columns: selected });
    setQuery('');
    setDragKey(null);
  }, [open, prefs]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const label = (key: string) => {
    const c = TABLE_COLUMNS.find((x) => x.key === key);
    return c ? columnLabel(c, lang) : key;
  };
  const withData = TABLE_COLUMNS.filter((c) => c.hasData);
  const ordered = order.map((k) => TABLE_COLUMNS.find((c) => c.key === k)).filter(Boolean) as typeof TABLE_COLUMNS;
  const shown = ordered.filter((c) => label(c.key).toLowerCase().includes(query.trim().toLowerCase()));
  const allOn = withData.every((c) => draft.columns.includes(c.key));

  const toggle = (key: string, on: boolean) => setDraft((d) => ({
    ...d, columns: on ? [...d.columns, key] : d.columns.filter((k) => k !== key),
  }));

  const move = (from: string, to: string) => setOrder((current) => {
    const next = [...current];
    const i = next.indexOf(from);
    const j = next.indexOf(to);
    if (i < 0 || j < 0) return current;
    next.splice(j, 0, ...next.splice(i, 1));
    return next;
  });
  /** What the table keeps: the chosen columns, in the order they sit in the dialog. */
  const chosen = () => order.filter((k) => draft.columns.includes(k));

  return (
    <div className="fixed inset-0 z-[2000] flex items-start justify-center px-4 pt-[28px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t.table.settings} onMouseDown={(e) => e.stopPropagation()}
        className="flex w-[690px] max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">

        <div className="flex h-14 shrink-0 items-center gap-2 px-5" style={{ borderBottom: `1px solid ${HAIRLINE}` }}>
          <h2 className="text-[15px] font-bold text-ink">{t.table.settings}</h2>
          <GearIcon className="size-4 text-brand" />
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="ms-auto grid size-8 shrink-0 place-items-center rounded-[8px] text-ink-dim transition hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="flex items-end gap-3">
            <label className="block flex-1 text-[12px] text-ink-dim">
              {t.table.defaultSort}
              <select value={draft.sort} onChange={(e) => setDraft({ ...draft, sort: e.target.value as TableSortKey })} className={`${field} mt-1`}>
                {TABLE_COLUMNS.filter((c) => c.sort).map((c) => <option key={c.key} value={c.sort}>{columnLabel(c, lang)}</option>)}
              </select>
            </label>
            <div className="flex h-[34px] items-center gap-4 text-[12px] text-ink">
              {(['asc', 'desc'] as const).map((dir) => (
                <label key={dir} className="flex cursor-pointer items-center gap-1.5">
                  <input type="radio" name="table-direction" checked={draft.dir === dir}
                    onChange={() => setDraft({ ...draft, dir })} className="size-[15px]" />
                  {dir === 'asc' ? t.table.asc : t.table.desc}
                </label>
              ))}
            </div>
          </div>

          <label className="mt-3 block text-[12px] text-ink-dim">
            {t.table.pageSize}
            <select value={draft.pageSize} onChange={(e) => setDraft({ ...draft, pageSize: Number(e.target.value) as PageSize })} className={`${field} mt-1`}>
              {SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>

          <div className="mt-4 flex items-center gap-2" style={{ borderTop: `1px solid ${HAIRLINE}`, paddingTop: 12 }}>
            <span className="text-[12.5px] font-semibold text-ink">{t.table.columns}</span>
            <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-ink-dim">
              <input type="checkbox" checked={allOn} onChange={(e) => setDraft({ ...draft, columns: e.target.checked ? withData.map((c) => c.key) : [] })} className="size-[14px] rounded" />
              {t.table.selectAll}
            </label>
            <div className="relative ms-auto w-[212px]">
              <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.table.searchColumns}
                className="h-[30px] w-full rounded-[10px] bg-[#F3F5F7] ps-3 pe-8 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
            </div>
          </div>

          <div className="mt-2 grid max-h-[300px] grid-cols-3 gap-2 overflow-y-auto p-0.5">
            {shown.map((column) => {
              const on = draft.columns.includes(column.key);
              return (
                <div key={column.key}
                  draggable
                  onDragStart={() => setDragKey(column.key)}
                  onDragOver={(e) => { if (dragKey) e.preventDefault(); }}
                  onDrop={() => { if (dragKey) move(dragKey, column.key); setDragKey(null); }}
                  className={`flex items-center gap-1.5 rounded-[8px] border px-2 py-[6px] text-[12px] ${
                    column.hasData ? 'border-line bg-shell text-ink' : 'border-line/60 bg-shell-2/40 text-ink-dim'}`}>
                  <span aria-hidden className={`select-none text-[11px] ${on ? 'cursor-grab text-ink-dim' : 'opacity-30'}`}>≡</span>
                  <span className="min-w-0 flex-1 truncate" title={columnLabel(column, lang)}>{columnLabel(column, lang)}</span>
                  <input type="checkbox" disabled={!column.hasData} checked={on}
                    onChange={(e) => toggle(column.key, e.target.checked)} className="size-[14px] rounded disabled:opacity-40" />
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex h-[62px] shrink-0 items-center justify-end gap-2 px-5" style={{ borderTop: `1px solid ${HAIRLINE}` }}>
          <button type="button" onClick={onClose}
            className="h-[34px] rounded-[8px] border bg-white px-[18px] text-[13px] font-semibold transition hover:bg-[#f2fbfe]"
            style={{ borderColor: ACCENT, color: ACCENT }}>
            {t.common.cancel}
          </button>
          <button type="button" disabled={draft.columns.length === 0} onClick={() => onSave({ ...draft, columns: chosen() })}
            className="h-[34px] rounded-[8px] px-[18px] text-[13px] font-bold text-white transition hover:brightness-95 disabled:opacity-40"
            style={{ backgroundColor: ACCENT }}>
            {t.common.save}
          </button>
        </div>
      </div>
    </div>
  );
}
