'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { VehicleStatus } from '@/lib/types';
import { ChevronIcon } from '../ui/icons';

export const STATUS_ORDER: VehicleStatus[] = ['moving', 'idle', 'stopped', 'offline'];

interface Props {
  /** Statuses currently applied; empty means every status. */
  value: VehicleStatus[];
  onApply: (next: VehicleStatus[]) => void;
}

/**
 * The status filter on the vehicles page: a dropdown that opens a checkbox popover with
 * "select all" and apply/cancel, the way the platform AWCIT compares us with does it.
 */
export function StatusFilter({ value, onApply }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<VehicleStatus[]>(value);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { if (open) setDraft(value); }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const all = draft.length === STATUS_ORDER.length;
  const toggle = (s: VehicleStatus) => setDraft((d) => (d.includes(s) ? d.filter((x) => x !== s) : [...d, s]));
  const summary = value.length === 0 ? t.list.all : value.map((s) => t.status[s]).join(' · ');

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog"
        className={`flex h-9 min-w-[13rem] items-center gap-2 rounded-xl bg-shell px-3 text-[12.5px] ring-1 transition ${open ? 'ring-brand' : 'ring-line hover:bg-shell-2'}`}>
        <span className={`min-w-0 flex-1 truncate text-start ${value.length === 0 ? 'text-ink-dim' : 'font-semibold text-ink'}`}>{summary}</span>
        <ChevronIcon className="size-4 shrink-0 text-ink-dim" />
      </button>

      {open && (
        <div role="dialog" aria-label={t.list.chooseStatus}
          className="absolute start-0 top-full z-40 mt-1 w-64 rounded-xl bg-shell p-1.5 shadow-2xl ring-1 ring-line">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[12.5px] font-semibold text-ink hover:bg-shell-2">
            <input type="checkbox" checked={all} onChange={() => setDraft(all ? [] : [...STATUS_ORDER])} className="size-4 rounded accent-brand" />
            {t.list.selectAll}
          </label>
          <div className="my-1 border-t border-line" />
          {STATUS_ORDER.map((s) => (
            <label key={s} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[12.5px] text-ink hover:bg-shell-2">
              <input type="checkbox" checked={draft.includes(s)} onChange={() => toggle(s)} className="size-4 rounded accent-brand" />
              {t.status[s]}
            </label>
          ))}
          <div className="mt-1 flex gap-1.5 border-t border-line pt-1.5">
            <button type="button" onClick={() => setOpen(false)}
              className="flex-1 rounded-lg bg-shell-2 py-2 text-[12px] font-semibold text-ink transition hover:bg-shell-3">{t.common.cancel}</button>
            <button type="button" onClick={() => { onApply(draft); setOpen(false); }}
              className="flex-1 rounded-lg bg-brand py-2 text-[12px] font-bold text-white transition hover:bg-brand-strong">{t.list.apply}</button>
          </div>
        </div>
      )}
    </div>
  );
}
