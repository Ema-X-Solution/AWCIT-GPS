'use client';
import { useState } from 'react';
import { useT } from '@/lib/i18n';
import { ChevronLeftGlyph, ChevronRightGlyph } from '@/components/ui/glyphs';
import type { PageSize } from '@/lib/types';

/** The platform offers two page sizes, not a ladder of them. A screen may ask for its own set. */
const SIZES: PageSize[] = [20, 100];

interface Props {
  page: number;
  totalPages: number;
  total: number;
  pageSize: PageSize;
  onPage: (page: number) => void;
  onPageSize: (size: PageSize) => void;
  /** The ladder this table offers; the platform's own two unless a screen says otherwise. */
  sizes?: PageSize[];
  /** The box that jumps to a page. The alerts table hides it, because the platform's has none. */
  showJump?: boolean;
}

/** Up to five page numbers around the current one, so a long result set stays one row tall. */
function windowOf(page: number, totalPages: number): number[] {
  const span = Math.min(5, totalPages);
  const start = Math.max(1, Math.min(page - 2, totalPages - span + 1));
  return Array.from({ length: span }, (_, i) => start + i);
}

/**
 * The footer under the table, in the platform's own order: rows per page and the total, then the
 * page numbers, then the box that jumps to one, the whole run sitting against the far end.
 */
export function TablePagination({ page, totalPages, total, pageSize, onPage, onPageSize, sizes = SIZES, showJump = true }: Props) {
  const t = useT();
  // The footer names the rows on screen, not the page size: "1-20 من 77", never "20 ل 77".
  const firstRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRow = Math.min(page * pageSize, total);
  const [jump, setJump] = useState('');
  const go = () => {
    const n = Number(jump);
    if (Number.isInteger(n) && n >= 1 && n <= Math.max(1, totalPages)) onPage(n);
    setJump('');
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 px-3 py-2 text-[12px] text-[#30313d]">
      <span>{t.table.pageSize}</span>
      <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value) as PageSize)}
        aria-label={t.table.pageSize}
        className="h-8 rounded-[10px] border border-[#dde3e8] bg-shell px-2 text-[12px] font-medium text-[#30313d] outline-none">
        {sizes.map((size) => <option key={size} value={size}>{size}</option>)}
      </select>
      <span className="tabular-nums">{t.table.range(firstRow, lastRow, total)}</span>

      <div className="flex items-center gap-1">
        <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label={t.table.prevPage}
          className="grid size-6 place-items-center rounded-lg text-muted transition hover:bg-shell-2 disabled:opacity-40">
          <ChevronRightGlyph className="size-2" />
        </button>
        {windowOf(page, Math.max(1, totalPages)).map((n) => (
          <button key={n} type="button" onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined}
            className={`grid size-6 place-items-center rounded-lg text-[12px] transition hover:bg-shell-2 ${
              n === page ? 'border border-[#dde3e8] font-medium text-[#30313d]' : 'text-[#30313d]'}`}>
            {n}
          </button>
        ))}
        <button type="button" onClick={() => onPage(page + 1)} disabled={page >= totalPages} aria-label={t.table.nextPage}
          className="grid size-6 place-items-center rounded-lg text-muted transition hover:bg-shell-2 disabled:opacity-40">
          <ChevronLeftGlyph className="size-2" />
        </button>
      </div>

      {showJump && <div className="flex items-center gap-2">
        <span>{t.table.goToPage}</span>
        <input value={jump} onChange={(e) => setJump(e.target.value.replace(/[^\d]/g, '').slice(0, 5))}
          onKeyDown={(e) => { if (e.key === 'Enter') go(); }} onBlur={go} inputMode="numeric" dir="ltr"
          className="h-[25px] w-8 rounded-lg border border-[#dde3e8] bg-shell px-1 text-center text-[12px] text-[#30313d] outline-none" />
      </div>}
    </div>
  );
}
