'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SearchIcon } from '@/components/ui/icons';

export interface PickableVehicle { id: string; name: string }

interface Props {
  vehicles: PickableVehicle[];
  selected: string[];
  onChange: (ids: string[]) => void;
  /** «يختار الاجهزة...» while nothing is picked. */
  placeholder: string;
  labels: { search: string; selectAll: string; close: string; notInGroup: string; empty: string };
  ariaLabel: string;
  disabled?: boolean;
  /** Marks the field red, the way the platform marks a field it refused. */
  invalid?: boolean;
  /** The closed field's own box, when the screen around it draws one of its own. */
  fieldClassName?: string;
}

const PAGE = 12;

/**
 * «الاجهزة»: the platform's own device field.
 *
 * Closed, it is a 30px box with the chosen names in it, or the placeholder. Open, it becomes a search
 * box with the group header, a two-column grid of checks, a page control and a footer that holds
 * «اختر الكل» and «إغلاق» — the same panel the platform opens under the same field.
 *
 * The panel is a popover of its own, not a browser `<select multiple>`: the platform's field is one
 * box that keeps its width, and a native list box cannot be styled to match it.
 */
export function VehiclePicker({ vehicles, selected, onChange, placeholder, labels, ariaLabel, disabled, invalid, fieldClassName }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const shown = useMemo(() => {
    const text = query.trim().toLowerCase();
    return text ? vehicles.filter((v) => v.name.toLowerCase().includes(text)) : vehicles;
  }, [vehicles, query]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages);
  const slice = shown.slice((current - 1) * PAGE, current * PAGE);
  const chosen = selected.filter((id) => vehicles.some((v) => v.id === id));

  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const allShownPicked = shown.length > 0 && shown.every((v) => selected.includes(v.id));
  const toggleAll = () => onChange(allShownPicked
    ? selected.filter((id) => !shown.some((v) => v.id === id))
    : [...new Set([...selected, ...shown.map((v) => v.id)])]);

  const names = chosen.map((id) => vehicles.find((v) => v.id === id)?.name ?? '').filter(Boolean);

  return (
    <div ref={box} className="relative">
      <button type="button" disabled={disabled} aria-label={ariaLabel} aria-expanded={open} aria-haspopup="listbox"
        onClick={() => { setOpen((o) => !o); setQuery(''); setPage(1); }}
        className={fieldClassName
          ? `${fieldClassName} ${disabled ? 'cursor-not-allowed text-ink-dim' : names.length ? 'text-ink' : 'text-muted'}`
          : `flex h-[30px] w-full items-center gap-2 rounded-[10px] border bg-shell px-3 text-start text-[12px] outline-none disabled:bg-shell-2 ${
            invalid ? 'border-red-500' : 'border-line'
          } ${disabled ? 'cursor-not-allowed text-ink-dim' : 'text-ink'}`}>
        <span className={`min-w-0 flex-1 truncate ${names.length ? 'text-ink' : 'text-ink-dim'}`}>
          {names.length ? names.join('، ') : placeholder}
        </span>
        <svg viewBox="0 0 12 12" aria-hidden className="size-3 shrink-0 text-ink-dim"><path d="M2 4.5 6 8.5l4-4" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
      </button>

      {open && (
        <div role="listbox" aria-multiselectable aria-label={ariaLabel}
          className="absolute start-0 top-[34px] z-[2100] w-full min-w-[420px] overflow-hidden rounded-[12px] border border-line bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
          <div className="relative border-b border-line px-3 py-2">
            <SearchIcon className="pointer-events-none absolute start-5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
            <input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              placeholder={labels.search} aria-label={labels.search}
              className="h-[30px] w-full rounded-[10px] bg-shell-2 ps-7 pe-3 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
          </div>

          <div className="flex items-center gap-2 border-b border-line px-3 py-1.5">
            <input type="checkbox" checked={allShownPicked} onChange={toggleAll} aria-label={labels.selectAll} className="size-[14px] rounded" />
            <span className="text-[12px] text-ink">{labels.notInGroup}</span>
          </div>

          <div className="grid max-h-[220px] grid-cols-2 gap-x-3 gap-y-1 overflow-y-auto px-3 py-2">
            {slice.map((v) => (
              <label key={v.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-1 py-1 text-[12px] text-ink hover:bg-shell-2">
                <input type="checkbox" checked={selected.includes(v.id)} onChange={() => toggle(v.id)} className="size-[14px] shrink-0 rounded" />
                <span className="min-w-0 flex-1 truncate">{v.name}</span>
              </label>
            ))}
            {shown.length === 0 && <p className="col-span-2 py-6 text-center text-[12px] text-ink-dim">{labels.empty}</p>}
          </div>

          <div className="flex items-center justify-center gap-2 border-t border-line py-1.5 text-[12px] text-ink-dim">
            <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={current <= 1}
              aria-label="previous" className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">›</button>
            <span className="grid size-6 place-items-center rounded-lg border border-line text-ink">{current}</span>
            <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={current >= pages}
              aria-label="next" className="grid size-6 place-items-center rounded-lg hover:bg-shell-2 disabled:opacity-40">‹</button>
          </div>

          <div className="flex items-center gap-3 border-t border-line px-3 py-2">
            <label className="flex items-center gap-1.5 text-[12px] text-ink">
              <input type="checkbox" checked={allShownPicked} onChange={toggleAll} className="size-[14px] rounded" />
              {labels.selectAll}
            </label>
            <button type="button" onClick={() => setOpen(false)}
              className="ms-auto flex h-[30px] items-center gap-1.5 rounded-[8px] border border-brand px-3 text-[12px] font-semibold text-brand hover:bg-brand/10">
              {labels.close}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
