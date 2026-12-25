'use client';
import type { ReactNode } from 'react';

/** One cell of a tab strip: the key the dialog switches on, the word it shows, and whether it can be chosen. */
export interface TabCell<K extends string = string> {
  key: K;
  label: ReactNode;
  /**
   * A tab that holds nothing yet keeps its place on the strip, switched off, as the platform draws it
   * rather than disappearing from the row.
   */
  disabled?: boolean;
}

interface Props<K extends string> {
  tabs: readonly TabCell<K>[];
  /** The key of the tab whose body is on screen. */
  active: K;
  onChange: (key: K) => void;
  /** Cells to a row; the rest wrap onto the next row, starting at the inline-start edge. */
  columns?: number;
  /**
   * Cells to a row on a phone. A strip of long Arabic words needs the width there, so a dialog may
   * split its row; it is the same strip either way. Defaults to `columns`.
   */
  phoneColumns?: number;
  /**
   * One row, however many tabs there are: each tab keeps its own width and the strip scrolls
   * sideways instead of wrapping. For a form whose nine tabs wrapped and left four of them alone on
   * a second row, which reads as a second group of tabs rather than one strip.
   */
  scroll?: boolean;
  /**
   * The tight strip the object form uses: 34px cells, a 3px underline and the chosen tab in the
   * brand's own colour, as the platform AWCIT compares with draws it.
   */
  compact?: boolean;
  className?: string;
}

/** Tailwind only keeps the classes it can see, so every count the app uses is written out. */
const COLUMNS: Record<number, string> = {
  1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5',
  6: 'grid-cols-6', 7: 'grid-cols-7', 8: 'grid-cols-8', 9: 'grid-cols-9', 10: 'grid-cols-10',
};
const PHONE_COLUMNS: Record<number, string> = {
  1: 'max-sm:grid-cols-1', 2: 'max-sm:grid-cols-2', 3: 'max-sm:grid-cols-3', 4: 'max-sm:grid-cols-4',
  5: 'max-sm:grid-cols-5',
};

/**
 * The platform's tab strip, drawn once for every dialog that has one: a band of bordered cells under
 * the header, the chosen cell filled with the dialog's own surface and underlined with the brand, a
 * tab with nothing behind it still in place and switched off. The add/edit vehicle form is the
 * reference; the alert form and the share form draw this same strip, so the tabs of one dialog are
 * the tabs of the next.
 *
 * The cells are buttons, so the keyboard reaches each of them and Enter or Space chooses one, which is
 * how the vehicle form has always behaved. A strip that wraps never scrolls sideways: no tab is ever
 * outside it.
 */
export function TabStrip<K extends string>({ tabs, active, onChange, columns = 6, phoneColumns, scroll = false, compact = false, className = '' }: Props<K>) {
  const wide = COLUMNS[columns] ?? COLUMNS[6];
  const phone = phoneColumns && phoneColumns !== columns ? PHONE_COLUMNS[phoneColumns] : '';
  // The tight strip is one row of equal cells whatever their labels are: the count decides the
  // columns, and every cell truncates its own word rather than taking a wider slice of the row.
  // The tight strip draws the six tabs the compared platform draws on its first row, and puts the
  // rest on a second row of the same height: nothing truncates, and the first row still reads the
  // way the reference does.
  const rows = compact
    ? Array.from({ length: Math.ceil(tabs.length / 6) }, (_, i) => tabs.slice(i * 6, i * 6 + 6))
    : [tabs as readonly TabCell<K>[]];
  const cell = (tab: TabCell<K>) => (
    <button key={tab.key} type="button" role="tab" disabled={tab.disabled}
      aria-selected={active === tab.key} onClick={() => !tab.disabled && onChange(tab.key)}
      className={`relative border-s border-line transition first:border-s-0 ${compact ? 'h-[34px] min-w-0 truncate px-1 pb-0 text-[11px]' : 'h-11 pb-0.5'} ${
        compact ? '' : scroll
          ? 'shrink-0 whitespace-nowrap px-2 text-[11px] sm:text-[12px]'
          : 'min-w-0 truncate px-1 text-[11px] sm:px-2 sm:text-[13px]'} ${
        active === tab.key
          ? compact
            ? 'bg-white font-medium text-brand after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:bg-brand'
            : 'bg-shell text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[5px] after:bg-brand'
          : tab.disabled
            ? 'cursor-not-allowed bg-shell-3/40 text-ink-dim/60'
            : `${compact ? 'text-ink-dim' : 'text-ink'} hover:bg-shell/70`}`}>
      {tab.label}
    </button>
  );
  if (compact) {
    return (
      <div className={`border-b border-line bg-shell-2 ${className}`}>
        {rows.map((row, i) => (
          <div role="tablist" key={i} className={`grid ${COLUMNS[row.length] ?? COLUMNS[6]} ${i ? 'border-t border-line' : ''}`}>
            {row.map(cell)}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div role="tablist"
      className={`${scroll ? 'flex overflow-x-auto' : `grid ${wide} ${phone}`} border-b border-line bg-shell-2 ${className}`}>
      {tabs.map(cell)}
    </div>
  );
}
