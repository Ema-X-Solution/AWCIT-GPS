'use client';
import { useT } from '@/lib/i18n';
import type { TableSortKey, VehicleTableRow } from '@/lib/types';
import { SortableHeader } from './SortableHeader';
import { VehicleCell } from './VehicleCell';
import type { TableColumn } from './vehicleColumns';

interface Props {
  rows: VehicleTableRow[];
  columns: TableColumn[];
  sort: TableSortKey;
  dir: 'asc' | 'desc';
  onSort: (key: TableSortKey) => void;
  onHide: (key: string) => void;
  loading: boolean;
  onClearFilter: () => void;
}

/** Grey rows while the first page loads, never a blank screen. */
function Skeleton({ columns }: { columns: number }) {
  return (
    <>
      {Array.from({ length: 8 }).map((_, r) => (
        <tr key={r} className="border-b border-line">
          {Array.from({ length: columns }).map((__, c) => (
            <td key={c} className="px-3 py-2.5"><span className="block h-3 w-full animate-pulse rounded bg-shell-3" /></td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** The table itself: a sticky header of sortable columns, the rows, and the two states it can be in. */
export function VehiclesTable({ rows, columns, sort, dir, onSort, onHide, loading, onClearFilter }: Props) {
  const t = useT();
  return (
    <div className="min-w-0 flex-1 overflow-auto bg-shell">
      <table className="w-full border-collapse text-[12.5px] text-ink">
        <thead className="sticky top-0 z-10 bg-shell-2 shadow-[0_1px_0_0_var(--color-line)]">
          <tr>
            {columns.map((column) => (
              <SortableHeader key={column.key} column={column} sort={sort} dir={dir} onSort={onSort} onHide={onHide}
                canHide={columns.length > 1} />
            ))}
          </tr>
        </thead>
        <tbody>
          {loading && rows.length === 0 ? <Skeleton columns={columns.length} /> : rows.map((row) => (
            <tr key={row.id} className="border-b border-line transition hover:bg-shell-2">
              {columns.map((column) => (
                <td key={column.key} className={`max-w-[22rem] px-3 py-2 align-middle ${column.align === 'end' ? 'text-end' : ''}`}>
                  <VehicleCell row={row} columnKey={column.key} kind={column.kind} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      {!loading && rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <p className="text-[13px] font-semibold text-ink">{t.table.empty}</p>
          <button type="button" onClick={onClearFilter}
            className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-shell-2">
            {t.table.clearFilter}
          </button>
        </div>
      )}
    </div>
  );
}
