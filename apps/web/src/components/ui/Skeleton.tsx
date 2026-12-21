'use client';

/**
 * The pale bar every skeleton on the screens is made of: the platform's own `bg-shell-3`, shimmering
 * with the same `animate-pulse` the vehicle cells use, and sized by whatever holds it.
 */
export function SkeletonBar({ className = '' }: { className?: string }) {
  return <span className={`block h-3 animate-pulse rounded bg-shell-3 ${className}`} />;
}

interface TableSkeletonProps {
  /** The columns the real row draws, without the trailing column the cog and the row menu share. */
  columns: number;
  /** How many rows to stand in for; the platform fills a screen. */
  rows?: number;
  /** The trailing 36px column; off for a table that ends on its last data column. */
  trailing?: boolean;
}

/**
 * The rows a table draws while its first page, its next page or a filter's answer is on the way:
 * the platform's 31px rows, its cell padding and one bar per column, so the table keeps its shape
 * instead of collapsing to a line of text and jumping when the rows arrive. Because the bars are
 * laid out as cells, the table's own column widths decide them, and the direction of the page
 * decides which end the rows start from.
 */
export function TableSkeleton({ columns, rows = 8, trailing = true }: TableSkeletonProps) {
  const cells = trailing ? columns + 1 : columns;
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r} className="h-[31px]" aria-hidden>
          {Array.from({ length: cells }).map((__, c) => (
            <td key={c} className="px-1 py-2 leading-[15px]">
              <SkeletonBar className="w-full" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/**
 * The same bars for a panel that lists rows or cards instead of drawing a table: one block per
 * item, in the panel's own padding, so the list holds its height while it loads.
 */
export function ListSkeleton({ rows = 6, className = '' }: { rows?: number; className?: string }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <li key={i} className={`flex items-center gap-2 px-2 py-2 ${className}`} aria-hidden>
          <SkeletonBar className="w-1/2" />
          <SkeletonBar className="ms-auto w-1/4" />
        </li>
      ))}
    </>
  );
}
