'use client';
import { useT } from '@/lib/i18n';
import type { TableSortKey, VehicleTableRow } from '@/lib/types';
import { CogGlyph } from '@/components/ui/glyphs';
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
  /** The cog in the last column opens the table settings, as the platform's does. */
  onOpenSettings: () => void;
  /** The row's own menu, built by the screen that knows the vehicle behind the row. */
  renderMenu: (row: VehicleTableRow) => React.ReactNode;
}

/** Grey rows while the first page loads, never a blank screen. */
function Skeleton({ columns }: { columns: number }) {
  return (
    <>
      {Array.from({ length: 8 }).map((_, r) => (
        <tr key={r} className="h-[31px]">
          {Array.from({ length: columns + 1 }).map((__, c) => (
            <td key={c} className="px-1 py-2 leading-[15px]"><span className="block h-3 w-full animate-pulse rounded bg-shell-3" /></td>
          ))}
        </tr>
      ))}
    </>
  );
}

/**
 * The table the platform draws: a white 35px header with a hairline above and below, 31px rows
 * with no dividers between them, a single pale hover, and the cog and the row menu sharing the
 * last 36px column.
 */
export function VehiclesTable({ rows, columns, sort, dir, onSort, onHide, loading, onClearFilter, onOpenSettings, renderMenu }: Props) {
  const t = useT();
  return (
    <div className="min-w-0 flex-1 overflow-auto bg-shell">
      {/* Narrow screens scroll the table sideways instead of clipping its last column, as the platform does. */}
      <table className="w-full min-w-max border-collapse border-b border-line bg-shell text-[12px] text-[#30313d]">
        <thead className="sticky top-0 z-10">
          <tr>
            {columns.map((column) => (
              <SortableHeader key={column.key} column={column} sort={sort} dir={dir} onSort={onSort} onHide={onHide}
                canHide={columns.length > 1} />
            ))}
            <th scope="col" className="w-9 border-y border-line bg-shell px-3 py-2 text-center">
              <button type="button" onClick={onOpenSettings} aria-label={t.table.settings} title={t.table.settings}
                className="inline-grid place-items-center text-muted transition hover:text-ink">
                <CogGlyph className="size-3" />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {loading && rows.length === 0 ? <Skeleton columns={columns.length} /> : rows.map((row) => (
            <tr key={row.id} className="h-[31px] transition hover:bg-row-hover">
              {columns.map((column, i) => (
                <td key={column.key} className={`whitespace-nowrap px-1 py-2 align-middle leading-[15px] ${i === 0 ? 'pl-4' : ''} ${column.align === 'end' ? 'text-end' : ''}`}>
                  <VehicleCell row={row} columnKey={column.key} kind={column.kind} />
                </td>
              ))}
              <td className="w-9 px-3 py-2 text-center leading-[15px]">{renderMenu(row)}</td>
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
