'use client';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { BellIcon, DeviceIcon, KebabIcon, TasksIcon } from '@/components/ui/icons';
import { useT } from '@/lib/i18n';
import { T } from '@/components/reports/injaz-ui';
import { periodsFor, type SummaryCardMeta, type SummaryPeriod } from '@/lib/summary';

const ICONS = { device: DeviceIcon, bell: BellIcon, tasks: TasksIcon } as const;

/**
 * One card of the summary screen: the reference's 45px header (glyph, title, the ⋮ that opens the
 * card's own period), then a body that scrolls inside the card instead of stretching the page.
 */
export function SummaryCard({ card, period, onPeriod, children, wide }: {
  card: SummaryCardMeta;
  period: SummaryPeriod;
  onPeriod?: (next: SummaryPeriod) => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const t = useT().summary;
  const Icon = ICONS[card.icon];
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const options = periodsFor(card.name);

  return (
    <section
      style={{
        display: 'flex', flexDirection: 'column', minWidth: 0, height: wide ? 471 : 347,
        background: T.white, border: `1px solid ${T.line}`, borderRadius: 12,
        boxShadow: '0 5px 14px rgba(17,37,62,0.11)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 45, flexShrink: 0, padding: 12 }}>
        <span style={{ display: 'inline-flex', color: T.accent }}><Icon className="size-[15px]" /></span>
        <span style={{ minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14, fontWeight: 500, color: T.ink }}>
          {t[card.title]}
        </span>
        {card.period && (
          <div ref={box} style={{ position: 'relative', marginInlineStart: 'auto' }}>
            <button type="button" aria-label={t.options} aria-expanded={open} onClick={() => setOpen((o) => !o)}
              style={{ display: 'grid', placeItems: 'center', width: 24, height: 24, borderRadius: 6, color: T.dim }}>
              <KebabIcon className="size-4" />
            </button>
            {open && (
              <div role="menu" style={{
                position: 'absolute', insetInlineEnd: 0, top: 28, zIndex: 40, width: 200,
                background: T.white, borderRadius: 10, boxShadow: '0 5px 18px rgba(0,0,0,0.18)', padding: 12,
              }}>
                <div style={{ borderBottom: `1px solid ${T.line}`, paddingBottom: 8, marginBottom: 8, fontSize: 12, fontWeight: 500, color: T.ink }}>
                  {t.options}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {options.map((key) => {
                    const active = key === period;
                    return (
                      <button key={key} type="button" role="menuitemradio" aria-checked={active}
                        onClick={() => { onPeriod?.(key); setOpen(false); }}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 8, height: 30, paddingInline: 8, borderRadius: 8,
                          fontSize: 12, fontWeight: active ? 600 : 400, color: active ? T.ink : T.dim,
                          background: active ? T.soft : 'transparent', textAlign: 'start',
                        }}>
                        <span style={{
                          display: 'grid', placeItems: 'center', width: 12, height: 12, borderRadius: '50%',
                          border: `1px solid ${active ? T.accent : T.line}`,
                        }}>{active && <span style={{ width: 6, height: 6, borderRadius: '50%', background: T.accent }} />}</span>
                        <span style={{ flex: 1 }}>{t.period[key]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      <div style={{ minHeight: 0, flex: 1, overflowY: wide ? 'hidden' : 'auto' }}>{children}</div>
    </section>
  );
}

/** A count table: the label on one side, the number on the other, zebra stripes like the reference. */
export function CountTable({ rows }: { rows: { key: string; label: string; count: number }[] }) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
      <tbody>
        {rows.map((row, i) => (
          <tr key={row.key} style={{ background: i % 2 === 1 ? T.soft : T.white }}>
            <td style={{ padding: '8px 4px 8px 16px', color: T.ink }}>{row.label}</td>
            <td style={{ padding: '8px 4px', textAlign: 'end', fontWeight: 500, color: T.ink, fontVariantNumeric: 'tabular-nums' }}>
              {row.count.toLocaleString('en-US')}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The card's own loading and empty states, so a slow card never looks like a broken one. */
export function CardNote({ text }: { text: string }) {
  return (
    <div style={{ display: 'grid', placeItems: 'center', height: '100%', minHeight: 120, padding: 16 }}>
      <span style={{ fontSize: 12, color: T.dim }}>{text}</span>
    </div>
  );
}
