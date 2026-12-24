'use client';
import { ReactNode } from 'react';
import { T } from '@/components/reports/injaz-ui';

/**
 * The summary screen's small pieces: the indicator tile, the ranked row with its proportion bar and
 * the status row with its share. They carry the screen's hierarchy - a number big enough to read at
 * a glance, its label quiet above it, and the proportion drawn under it instead of in a table.
 */

export function Kpi({ label, value, unit, sub, tone = 'ink', loading = false }: {
  label: string; value: string; unit?: string; sub?: string; tone?: 'ink' | 'ok' | 'bad' | 'accent';
  /** The figure is still being read: the tile draws bars where the number and its note go, never a zero. */
  loading?: boolean;
}) {
  const color = tone === 'ok' ? '#00AD5C' : tone === 'bad' ? '#DF1B41' : tone === 'accent' ? T.accent : T.ink;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, padding: '14px 16px' }}>
      <span style={{ fontSize: 11.5, fontWeight: 500, color: T.dim, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 4, color, fontSize: 27, fontWeight: 700, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>
        {loading
          ? <span aria-hidden className="animate-pulse" style={{ display: 'inline-block', width: 64, height: 22, borderRadius: 6, background: T.soft }} />
          : <>{value}{unit && <span style={{ fontSize: 12, fontWeight: 500, color: T.dim }}>{unit}</span>}</>}
      </span>
      {loading
        ? <span aria-hidden className="animate-pulse" style={{ display: 'inline-block', width: 84, height: 9, borderRadius: 4, background: T.soft }} />
        : sub && <span style={{ fontSize: 11, color: T.dim, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</span>}
    </div>
  );
}

/** One row of a ranking: the label, the number, and a bar whose length is the row's share. */
export function RankRow({ label, count, share, color }: { label: string; count: number; share: number; color: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, padding: '9px 0' }}>
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 }} />
      {/* The label gives way before the number does: it shrinks to an ellipsis, the count never moves. */}
      <span style={{ flex: '0 1 auto', minWidth: 0, maxWidth: 176, fontSize: 12, color: T.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      <span style={{ position: 'relative', flex: '1 1 24px', minWidth: 16, height: 8, borderRadius: 4, background: T.soft, overflow: 'hidden' }}>
        <span style={{ position: 'absolute', insetBlock: 0, insetInlineStart: 0, width: `${Math.max(2, Math.round(share * 100))}%`, borderRadius: 4, background: color }} />
      </span>
      <span style={{ flex: 'none', minWidth: 24, textAlign: 'end', fontSize: 15, fontWeight: 600, color: T.ink, fontVariantNumeric: 'tabular-nums' }}>{count.toLocaleString('en-US')}</span>
    </div>
  );
}

/** A card's body wrapper: the same quiet padding everywhere, so the screen reads as one grid. */
export function CardBody({ children, pad = 16 }: { children: ReactNode; pad?: number }) {
  return <div style={{ minHeight: 0, flex: 1, overflow: 'auto', padding: pad }}>{children}</div>;
}
