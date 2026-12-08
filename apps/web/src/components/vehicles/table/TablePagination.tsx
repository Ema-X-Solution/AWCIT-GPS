'use client';
import { useState } from 'react';
import { useT } from '@/lib/i18n';
import { ChevronIcon } from '@/components/ui/icons';
import type { PageSize } from '@/lib/types';

const SIZES: PageSize[] = [20, 100, 200];

interface Props {
  page: number;
  totalPages: number;
  total: number;
  pageSize: PageSize;
  onPage: (page: number) => void;
  onPageSize: (size: PageSize) => void;
}

/** Up to five page numbers around the current one, so a long result set stays one row tall. */
function windowOf(page: number, totalPages: number): number[] {
  const span = Math.min(5, totalPages);
  const start = Math.max(1, Math.min(page - 2, totalPages - span + 1));
  return Array.from({ length: span }, (_, i) => start + i);
}

/** The footer under the table: rows per page, the page numbers, and the box that jumps to one. */
export function TablePagination({ page, totalPages, total, pageSize, onPage, onPageSize }: Props) {
  const t = useT();
  const [jump, setJump] = useState('');
  const go = () => {
    const n = Number(jump);
    if (Number.isInteger(n) && n >= 1 && n <= Math.max(1, totalPages)) onPage(n);
    setJump('');
  };
  const btn = 'grid size-7 place-items-center rounded-lg border border-line text-ink-dim transition hover:bg-shell-2 hover:text-ink disabled:opacity-40';

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-shell px-3 py-2.5 text-[12px] text-ink-dim">
      <div className="flex items-center gap-2">
        <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value) as PageSize)}
          aria-label={t.table.pageSize}
          className="h-8 rounded-lg bg-shell-2 px-2 text-[12px] text-ink outline-none ring-1 ring-transparent focus:bg-shell focus:ring-brand">
          {SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
        </select>
        <span>{t.table.perPage}</span>
      </div>

      <div className="flex items-center gap-1">
        <button type="button" className={btn} onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="previous">
          <ChevronIcon className="size-3.5 rotate-180 rtl:rotate-0" />
        </button>
        {windowOf(page, Math.max(1, totalPages)).map((n) => (
          <button key={n} type="button" onClick={() => onPage(n)}
            className={`grid size-7 place-items-center rounded-lg border text-[12px] font-semibold transition ${n === page ? 'border-brand bg-brand text-white' : 'border-line text-ink hover:bg-shell-2'}`}>
            {n}
          </button>
        ))}
        <button type="button" className={btn} onClick={() => onPage(page + 1)} disabled={page >= totalPages} aria-label="next">
          <ChevronIcon className="size-3.5 rtl:rotate-180" />
        </button>
      </div>

      <label className="flex items-center gap-2">
        <span>{t.table.goToPage}</span>
        <input value={jump} onChange={(e) => setJump(e.target.value.replace(/[^\d]/g, '').slice(0, 5))}
          onKeyDown={(e) => { if (e.key === 'Enter') go(); }} onBlur={go} inputMode="numeric" dir="ltr"
          className="h-8 w-14 rounded-lg bg-shell-2 px-2 text-center text-[12px] text-ink outline-none ring-1 ring-transparent focus:bg-shell focus:ring-brand" />
      </label>

      <span className="ms-auto tabular-nums">{t.table.total(total)} · {t.table.page} {page} {t.table.of} {Math.max(1, totalPages)}</span>
    </div>
  );
}
