'use client';
import { useLang, useT } from '@/lib/i18n';
import { CloseIcon } from '@/components/ui/icons';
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

/** A header that sorts on click and hides its column on the ×, like the platform's table. */
export function SortableHeader({ column, sort, dir, onSort, onHide, canHide }: Props) {
  const t = useT();
  const { lang } = useLang();
  const label = columnLabel(column, lang);
  const active = column.sort && column.sort === sort;
  return (
    <th scope="col" className={`whitespace-nowrap px-3 py-2 text-start text-[11.5px] font-semibold text-ink-dim ${column.align === 'end' ? 'text-end' : ''}`}>
      <span className="inline-flex items-center gap-1">
        {column.sort ? (
          <button type="button" onClick={() => onSort(column.sort as TableSortKey)} title={t.table.sortBy}
            className={`inline-flex items-center gap-1 hover:text-ink ${active ? 'text-ink' : ''}`}>
            {label}
            <span aria-hidden className="text-[9px]">{active ? (dir === 'asc' ? '▲' : '▼') : '↕'}</span>
          </button>
        ) : (
          <span>{label}</span>
        )}
        {canHide && (
          <button type="button" onClick={() => onHide(column.key)} title={t.table.hideColumn} aria-label={`${t.table.hideColumn} ${label}`}
            className="grid size-4 place-items-center rounded text-ink-dim/60 hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-2.5" />
          </button>
        )}
      </span>
    </th>
  );
}
