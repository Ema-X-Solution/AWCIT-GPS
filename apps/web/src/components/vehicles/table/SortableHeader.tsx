'use client';
import { useLang, useT } from '@/lib/i18n';
import { AscDescGlyph, AscGlyph, DescGlyph, TimesGlyph } from '@/components/ui/glyphs';
import type { TableSortKey } from '@/lib/types';
import { columnLabel, type TableColumn } from './vehicleColumns';

interface Props {
  column: TableColumn;
  sort: TableSortKey;
  dir: 'asc' | 'desc';
  onSort: (key: TableSortKey) => void;
  onHide: (key: string) => void;
  /** The last visible column keeps its × off, so the table can never be emptied by accident. */
  canHide: boolean;
}

/**
 * A header the way the platform draws one: a 35px row on white, 12px medium text, the pale
 * sort mark at the far end of every sortable column, and the × that drops the column appearing
 * only under the pointer.
 */
export function SortableHeader({ column, sort, dir, onSort, onHide, canHide }: Props) {
  const t = useT();
  const { lang } = useLang();
  const label = columnLabel(column, lang);
  const active = column.sort && column.sort === sort;
  return (
    <th scope="col"
      onClick={column.sort ? () => onSort(column.sort as TableSortKey) : undefined}
      className={`group h-[35px] whitespace-nowrap border-y border-line bg-shell px-1 py-2 text-[12px] font-medium leading-[18px] text-[#30313d] ${
        column.align === 'end' ? 'text-end' : 'text-start'} ${column.sort ? 'cursor-pointer' : ''}`}>
      <span className="flex w-full items-center gap-1 leading-[18px]">
        {column.sort && (
          active
            ? (dir === 'asc' ? <AscGlyph className="size-[18px] shrink-0 text-[#30313d]" /> : <DescGlyph className="size-[18px] shrink-0 text-[#30313d]" />)
            : <AscDescGlyph className="size-[18px] shrink-0 text-row-divider" />
        )}
        <span className="truncate">{label}</span>
        {canHide && (
          <button type="button" title={t.table.hideColumn} aria-label={`${t.table.hideColumn} ${label}`}
            onClick={(e) => { e.stopPropagation(); onHide(column.key); }}
            className="ms-auto grid size-4 shrink-0 place-items-center rounded text-muted opacity-0 transition hover:text-ink group-hover:opacity-100">
            <TimesGlyph className="size-3" />
          </button>
        )}
      </span>
    </th>
  );
}
