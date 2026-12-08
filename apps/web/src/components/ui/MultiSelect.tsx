'use client';
import { useMemo, useState } from 'react';
import { SearchIcon } from './icons';

export interface MultiSelectOption { key: string; label: string }

interface Props {
  options: MultiSelectOption[];
  value: string[];
  onChange: (next: string[]) => void;
  /** How many columns the checkboxes are laid out in; one is a plain list. */
  columns?: number;
  /** Optional label that opens the row, so the search and the links sit on its line. */
  label?: string;
  /** Classes for the checkbox grid itself, when the caller draws a box around it. */
  boxClassName?: string;
  searchLabel: string;
  selectAllLabel: string;
  clearAllLabel: string;
  emptyLabel: string;
}

/**
 * A checkbox list with a search box and "select all" / "clear all", the shape the platform's
 * filter uses. Select-all and clear-all work on what the search currently shows, so typing
 * "مت" and pressing select all picks exactly the matches.
 */
export function MultiSelect({ options, value, onChange, columns = 1, label, boxClassName, searchLabel, selectAllLabel, clearAllLabel, emptyLabel }: Props) {
  const [query, setQuery] = useState('');
  const shown = useMemo(
    () => options.filter((o) => o.label.toLowerCase().includes(query.trim().toLowerCase())),
    [options, query],
  );
  const toggle = (key: string) => onChange(value.includes(key) ? value.filter((k) => k !== key) : [...value, key]);
  const selectAll = () => onChange([...new Set([...value, ...shown.map((o) => o.key)])]);
  const clearAll = () => onChange(value.filter((k) => !shown.some((o) => o.key === k)));

  return (
    <div>
      <div className="flex items-center gap-2">
        {label && <span className="shrink-0 text-[12px] font-medium text-ink-dim">{label}</span>}
        <div className="flex shrink-0 items-center gap-2 text-[12px] font-semibold text-brand">
          <button type="button" onClick={selectAll} className="hover:underline">{selectAllLabel}</button>
          <span className="h-4 w-px bg-line" aria-hidden />
          <button type="button" onClick={clearAll} className="hover:underline">{clearAllLabel}</button>
        </div>
        <div className="relative ms-auto w-44">
          <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={searchLabel} aria-label={searchLabel}
            className="h-8 w-full rounded-full bg-shell-2 ps-3 pe-8 text-[12px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand" />
        </div>
      </div>

      <div className={boxClassName ?? 'mt-2 grid gap-x-6'} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {shown.map((o) => (
          <label key={o.key} className="flex cursor-pointer items-center gap-2 py-[5px] text-[12.5px] text-ink">
            <input type="checkbox" checked={value.includes(o.key)} onChange={() => toggle(o.key)} className="size-[15px] shrink-0 rounded" />
            <span className="truncate">{o.label}</span>
          </label>
        ))}
        {shown.length === 0 && <p className="col-span-full py-2 text-[12px] text-ink-dim">{emptyLabel}</p>}
      </div>
    </div>
  );
}
