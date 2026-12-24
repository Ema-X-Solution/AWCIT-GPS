'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { CloseIcon, GearIcon, SearchIcon } from '@/components/ui/icons';
import { EVENT_COLUMNS, type AlertsTablePrefs, type EventColumn } from '@/lib/alerts';
import type { PageSize } from '@/lib/types';

interface Props {
  open: boolean;
  prefs: AlertsTablePrefs;
  onClose: () => void;
  onSave: (next: AlertsTablePrefs) => void;
}

const SIZES: PageSize[] = [20, 100];
const ACCENT = '#0AA5CA';
const HAIRLINE = '#DDE3E8';
const field = 'h-[34px] w-full rounded-[8px] bg-[#F3F5F7] px-2.5 text-[12px] text-ink outline-none';

/**
 * The events table's settings, the same panel the vehicles table opens and the platform draws: the
 * default sort column with its two radios, the rows per page, and the columns as chips carrying a
 * drag handle and a checkbox, so a column is hidden by unticking it and moved by dragging it. Only
 * the six columns the events api fills are listed; a column left unticked is simply not drawn.
 */
export function AlertsTableSettings({ open, prefs, onClose, onSave }: Props) {
  const t = useT();
  const [draft, setDraft] = useState<AlertsTablePrefs>(prefs);
  /** Every column in the order it is drawn in: the saved order, then the rest. */
  const [order, setOrder] = useState<EventColumn[]>([...EVENT_COLUMNS]);
  const [query, setQuery] = useState('');
  const [dragKey, setDragKey] = useState<EventColumn | null>(null);

  useEffect(() => {
    if (!open) return;
    const chosen = prefs.columns.filter((c): c is EventColumn => (EVENT_COLUMNS as readonly string[]).includes(c));
    setOrder([...chosen, ...EVENT_COLUMNS.filter((c) => !chosen.includes(c))]);
    setDraft({ ...prefs, columns: chosen.length ? chosen : [...EVENT_COLUMNS] });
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

  const label = (key: EventColumn) => t.alerts.table[key];
  const shown = order.filter((c) => label(c).toLowerCase().includes(query.trim().toLowerCase()));
  const allOn = EVENT_COLUMNS.every((c) => draft.columns.includes(c));

  const toggle = (key: EventColumn, on: boolean) => setDraft((d) => ({
    ...d, columns: on ? [...d.columns, key] : d.columns.filter((k) => k !== key),
  }));

  const move = (from: EventColumn, to: EventColumn) => setOrder((current) => {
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
        className="flex max-h-[calc(100dvh-2rem)] w-[690px] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">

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
              <select value={draft.sort} onChange={(e) => setDraft({ ...draft, sort: e.target.value as EventColumn })} className={`${field} mt-1`}>
                {EVENT_COLUMNS.map((c) => <option key={c} value={c}>{label(c)}</option>)}
              </select>
            </label>
            <div className="flex h-[34px] items-center gap-4 text-[12px] text-ink">
              {(['asc', 'desc'] as const).map((dir) => (
                <label key={dir} className="flex cursor-pointer items-center gap-1.5">
                  <input type="radio" name="alerts-table-direction" checked={draft.dir === dir}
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
              <input type="checkbox" checked={allOn}
                onChange={(e) => setDraft({ ...draft, columns: e.target.checked ? [...EVENT_COLUMNS] : [] })} className="size-[14px] rounded" />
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
              const on = draft.columns.includes(column);
              return (
                <div key={column}
                  draggable
                  onDragStart={() => setDragKey(column)}
                  onDragOver={(e) => { if (dragKey) e.preventDefault(); }}
                  onDrop={() => { if (dragKey) move(dragKey, column); setDragKey(null); }}
                  className="flex items-center gap-1.5 rounded-[8px] border border-line bg-shell px-2 py-[6px] text-[12px] text-ink">
                  <span aria-hidden className={`select-none text-[11px] ${on ? 'cursor-grab text-ink-dim' : 'opacity-30'}`}>≡</span>
                  <span className="min-w-0 flex-1 truncate" title={label(column)}>{label(column)}</span>
                  <input type="checkbox" checked={on} aria-label={label(column)}
                    onChange={(e) => toggle(column, e.target.checked)} className="size-[14px] rounded" />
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
