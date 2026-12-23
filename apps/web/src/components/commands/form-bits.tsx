'use client';
import { ReactNode } from 'react';
import { T } from '@/components/reports/injaz-ui';

/**
 * The pieces both command dialogs are drawn from: the send dialog and the schedule dialog ask for the
 * same channel pair, the same device box and the same kind list, and they must not drift apart.
 */

/** The four kinds the reference lists. The first and the last have no wire format here yet. */
export const KINDS: { key: string; soon?: boolean }[] = [
  { key: 'serial', soon: true },
  { key: 'custom' },
  { key: 'photo' },
  { key: 'video', soon: true },
];

/** The four names, in the reference's own words. */
export function kindLabel(c: { kindSerial: string; kindCustom: string; kindPhoto: string; kindVideo: string }, key: string): string {
  return ({ serial: c.kindSerial, custom: c.kindCustom, photo: c.kindPhoto, video: c.kindVideo } as Record<string, string>)[key] ?? key;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 500, color: T.ink }}>{label}</span>
      {children}
    </div>
  );
}

/** The reference's radio pair: one filled dot, and a second option greyed out. */
export function Radio({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: () => void }) {
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: disabled ? T.muted : T.ink, cursor: disabled ? 'not-allowed' : 'pointer' }}>
      <span style={{
        display: 'grid', placeItems: 'center', width: 15, height: 15, borderRadius: 999,
        border: `1px solid ${checked ? T.accent : T.line}`, background: T.white,
      }}>
        {checked && <span style={{ width: 7, height: 7, borderRadius: 999, background: T.accent }} />}
      </span>
      <input type="radio" checked={checked} disabled={disabled} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

export const boxStyle = {
  width: '100%', height: 34, borderRadius: 8, paddingInline: 10, fontSize: 12,
  border: `1px solid ${T.line}`, background: T.field, color: T.ink, outline: 'none',
} as const;

export const panelStyle = {
  position: 'absolute', insetInlineStart: 0, insetInlineEnd: 0, top: 36, zIndex: 20,
  background: T.white, borderRadius: 10, border: `1px solid ${T.line}`,
  boxShadow: '0 10px 30px rgba(10,21,48,0.18)', overflow: 'hidden',
} as const;
