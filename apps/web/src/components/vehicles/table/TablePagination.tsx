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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line bg-shell px-3 py-2.5 text-[12px] text-ink-dim">
      <span>{t.table.pageSize}</span>
      <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value) as PageSize)}
        aria-label={t.table.pageSize}
        className="h-8 rounded-lg bg-shell-2 px-2 text-[12px] text-ink outline-none ring-1 ring-transparent focus:bg-shell focus:ring-brand">
        {SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
      </select>
      <span className="tabular-nums">{t.table.total(total)}</span>

      <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="previous"
        className="grid size-7 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-2 hover:text-ink disabled:opacity-40">
        <ChevronIcon className="size-3.5 rotate-180 rtl:rotate-0" />
      </button>
      {windowOf(page, Math.max(1, totalPages)).map((n) => (
        <button key={n} type="button" onClick={() => onPage(n)}
          aria-current={n === page ? 'page' : undefined}
          className={`grid size-7 place-items-center rounded-lg text-[12px] transition hover:bg-shell-2 ${n === page ? 'border border-line text-ink' : 'text-ink-dim'}`}>
          {n}
        </button>
      ))}
      <button type="button" onClick={() => onPage(page + 1)} disabled={page >= totalPages} aria-label="next"
        className="grid size-7 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-2 hover:text-ink disabled:opacity-40">
        <ChevronIcon className="size-3.5 rtl:rotate-180" />
      </button>

      <label className="flex items-center gap-2">
        <span>{t.table.goToPage}</span>
        <input value={jump} onChange={(e) => setJump(e.target.value.replace(/[^\d]/g, '').slice(0, 5))}
          onKeyDown={(e) => { if (e.key === 'Enter') go(); }} onBlur={go} inputMode="numeric" dir="ltr"
          className="h-8 w-14 rounded-lg border border-line bg-shell px-2 text-center text-[12px] text-ink outline-none focus:ring-brand" />
      </label>
    </div>
  );
}
