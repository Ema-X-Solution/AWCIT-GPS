'use client';
import { useEffect, useState } from 'react';

/**
 * A skeleton that appears for a frame is worse than no skeleton: it reads as a flicker, not as work.
 * Every shape below waits this long before it is drawn; an answer that arrives sooner shows nothing.
 */
const SHOW_AFTER_MS = 200;

function useShown(ms: number = SHOW_AFTER_MS): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return shown;
}

/**
 * The pale bar every skeleton on the screens is made of: the platform's own `bg-shell-3`, shimmering
 * with the same `animate-pulse` the vehicle cells use, and sized by whatever holds it.
 */
export function SkeletonBar({ className = '' }: { className?: string }) {
  const shown = useShown();
  if (!shown) return null;
  return <span className={`block h-3 animate-pulse rounded bg-shell-3 ${className}`} />;
}

interface TableSkeletonProps {
  /** The columns the real row draws, without the trailing column the cog and the row menu share. */
  columns: number;
  /** How many rows to stand in for; the platform fills a screen. */
  rows?: number;
  /** The trailing 36px column; off for a table that ends on its last data column. */
  trailing?: boolean;
  /** The row height the real table uses, so the skeleton does not make the table jump when it fills. */
  rowHeight?: number;
}

/**
 * The rows a table draws while its first page, its next page or a filter's answer is on the way:
 * the platform's 31px rows, its cell padding and one bar per column, so the table keeps its shape
 * instead of collapsing to a line of text and jumping when the rows arrive. Because the bars are
 * laid out as cells, the table's own column widths decide them, and the direction of the page
 * decides which end the rows start from.
 */
export function TableSkeleton({ columns, rows = 8, trailing = true, rowHeight = 31 }: TableSkeletonProps) {
  if (!useShown()) return null;
  const cells = trailing ? columns + 1 : columns;
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r} style={{ height: rowHeight }} aria-hidden>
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
  if (!useShown()) return null;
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

/**
 * A few lines of text that is on its way: a search that is running, a count that has not arrived.
 * The widths are uneven on purpose - a stack of equal bars reads as a table, not as a sentence.
 */
export function LinesSkeleton({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  if (!useShown()) return null;
  const widths = ['w-3/4', 'w-1/2', 'w-2/3', 'w-2/5'];
  return (
    <div className={`flex flex-col gap-1.5 ${className}`} aria-hidden>
      {Array.from({ length: lines }).map((_, i) => (
        <SkeletonBar key={i} className={widths[i % widths.length]} />
      ))}
    </div>
  );
}

/**
 * A card whose number has not arrived: its title, a figure where the value goes, and a caption.
 * Used by the summary cards, so a slow card keeps its box and the page does not reflow when it fills.
 */
export function CardSkeleton({ className = '' }: { className?: string }) {
  if (!useShown()) return null;
  return (
    <div className={`flex h-full min-h-[120px] flex-col gap-2 p-4 ${className}`} aria-hidden>
      <SkeletonBar className="h-2.5 w-1/3" />
      <SkeletonBar className="mt-1 h-6 w-1/2" />
      <SkeletonBar className="h-2.5 w-2/3" />
      <SkeletonBar className="mt-auto h-8 w-full" />
    </div>
  );
}

/**
 * A form that is still reading what it needs: label, field, label, field, as tall as the real ones.
 */
export function FormSkeleton({ rows = 4, className = '' }: { rows?: number; className?: string }) {
  if (!useShown()) return null;
  return (
    <div className={`flex flex-col gap-3 p-4 ${className}`} aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <SkeletonBar className="h-2.5 w-24" />
          <SkeletonBar className="h-8 w-full" />
        </div>
      ))}
    </div>
  );
}
