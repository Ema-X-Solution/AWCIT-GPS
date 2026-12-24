'use client';
/**
 * The building blocks the reports screen is drawn from, measured off the reference platform's own
 * markup on 2026-12-21: the same field heights, the same borders, the same dropdown shapes.
 *
 * Kept in one file so the page and the form cannot drift apart: both ask for the same select, the
 * same field label, the same modal frame, and get the reference's look.
 */
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { CheckIcon, ChevronIcon, CloseIcon, SearchIcon } from '@/components/ui/icons';

/**
 * The reference's own palette, read from its computed styles on 2026-12-21.
 *
 * The values live in CSS variables rather than in the constants, because light mode is theirs
 * exactly and dark mode is ours: the shell's dark tokens take over under `data-theme="dark"`.
 */
export const T = {
  accent: 'var(--rp-accent)',
  accentText: 'var(--rp-accent-text)',
  ink: 'var(--rp-ink)',
  dim: 'var(--rp-dim)',
  placeholder: 'var(--rp-placeholder)',
  line: 'var(--rp-line)',
  soft: 'var(--rp-soft)',
  field: 'var(--rp-field)',
  white: 'var(--rp-surface)',
  hover: 'var(--rp-hover)',
  menu: 'var(--rp-menu)',
  menuInk: 'var(--rp-menu-ink)',
  muted: 'var(--rp-muted)',
  menuLine: 'var(--rp-menu-line)',
  font: '"SF Pro Text", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
} as const;

/** Light is the reference's palette; dark is the shell's own tokens, same layout. */
export function paletteVars(theme: 'light' | 'dark'): Record<string, string> {
  if (theme === 'dark') {
    return {
      '--rp-accent': '#2fa8dd',
      '--rp-accent-text': '#7fd3f5',
      '--rp-ink': '#e8eef8',
      '--rp-dim': '#94a3ba',
      '--rp-placeholder': '#5f7189',
      '--rp-line': '#26334b',
      '--rp-soft': '#131d30',
      '--rp-field': '#131d30',
      '--rp-surface': '#0f1727',
      '--rp-range': 'rgba(47,168,221,0.25)',
      '--rp-muted': '#55647D',
      '--rp-hover': '#1a2740',
      '--rp-menu': '#16223a',
      '--rp-menu-ink': '#e8eef8',
      '--rp-menu-line': '#26334b',
    };
  }
  return {
    '--rp-accent': '#0AA5CA',
    '--rp-accent-text': '#1CB4D9',
    '--rp-ink': '#30313D',
    '--rp-dim': '#6B7485',
    '--rp-placeholder': '#C5CAD3',
    '--rp-line': '#DDE3E8',
    '--rp-soft': '#EFF2F7',
    '--rp-field': '#F3F5F7',
    '--rp-surface': '#FFFFFF',
    '--rp-range': '#D8F2F9',
    '--rp-muted': '#AAB3C0',
    '--rp-hover': '#F3F5F7',
    '--rp-menu': '#FFFFFF',
    '--rp-menu-ink': '#4C4E61',
    '--rp-menu-line': 'transparent',
  };
}

export const labelStyle = { fontSize: 12, fontWeight: 500, color: T.ink, marginBottom: 2 } as const;

/** A field: the reference's label over its control, nothing else. */
export function Field({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className} style={{ display: 'flex', flexDirection: 'column' }}>
      <span style={labelStyle}>{label}</span>
      {children}
    </div>
  );
}

/** Whether a media query holds right now, kept current as the window is resized. */
function useMedia(query: string): boolean {
  const [holds, setHolds] = useState(false);
  useEffect(() => {
    const list = window.matchMedia(query);
    const read = () => setHolds(list.matches);
    read();
    list.addEventListener('change', read);
    return () => list.removeEventListener('change', read);
  }, [query]);
  return holds;
}

export interface Option { key: string; label: string }

/** The reference's select: a bordered box with a chevron, opening a searchable panel. */
export function Select({ value, options, onChange, onClear, placeholder, searchable = false, disabled = false, width, placeholderColor, invalid = false }: {
  value: string;
  options: Option[];
  onChange: (key: string) => void;
  /** Given, the box shows a clear button once something is chosen: a pick the operator can undo. */
  onClear?: () => void;
  placeholder: string;
  searchable?: boolean;
  disabled?: boolean;
  width?: number | string;
  /** Some panels need the empty state to be legible at a glance, so they pass a darker grey. */
  placeholderColor?: string;
  /** A field the last submit was refused for: the box takes the same red as the message under it. */
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  // Where the panel is drawn: the list is part of the field, so it must stay inside whatever dialog it
  // sits in. It opens downward when there is room, upward when there is not, and takes the height the
  // dialog has left over - so a long list is reached by scrolling the list, not the dialog behind it.
  const [at, setAt] = useState<{ down: boolean; maxHeight: number } | null>(null);
  const current = options.find((o) => o.key === value);

  const place = () => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    // The panel is clipped by whatever scrolls it, so measure against that box: a dialog body that
    // scrolls would otherwise cut the search row off the top of a list opening upward.
    let frame = box.current?.closest('[role=dialog]')?.getBoundingClientRect();
    for (let el = box.current?.parentElement; el; el = el.parentElement) {
      const overflow = getComputedStyle(el).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') { frame = el.getBoundingClientRect(); break; }
    }
    const topLimit = (frame ? frame.top : 0) + 8;
    const bottomLimit = (frame ? frame.bottom : window.innerHeight) - 8;
    const below = bottomLimit - rect.bottom - 8;
    const above = rect.top - topLimit - 8;
    const down = below >= 200 || below >= above;
    setAt({ down, maxHeight: Math.max(150, Math.min(420, down ? below : above)) });
  };

  useEffect(() => {
    if (!open) { setAt(null); return; }
    place();
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    // The dialog can scroll under the panel: the panel follows its field instead of drifting off it.
    const onScroll = () => place();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? options.filter((o) => o.label.toLowerCase().includes(needle)) : options;
  }, [options, query]);

  return (
    <div ref={box} style={{ position: 'relative', width }}>
      <div
        role="combobox" aria-expanded={open} tabIndex={disabled ? -1 : 0}
        onClick={() => { if (!disabled) { setOpen((o) => !o); setQuery(''); } }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!disabled) setOpen((o) => !o); } }}
        style={{
          display: 'flex', alignItems: 'center', gap: 6, height: 34, borderRadius: 10,
          border: `1px solid ${open ? T.accent : invalid ? '#DF1B41' : T.line}`, background: disabled ? T.field : T.white,
          paddingInline: 12, cursor: disabled ? 'not-allowed' : 'pointer',
        }}
      >
        <span style={{
          flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          fontSize: 12, fontWeight: current ? 500 : 400, color: current ? T.ink : placeholderColor ?? T.placeholder,
        }}>{current?.label ?? placeholder}</span>
        {onClear && current && (
          // Undo the pick without opening the list: the value goes, the box stays where it is.
          <button type="button" aria-label={placeholder} title={placeholder}
            onClick={(e) => { e.stopPropagation(); onClear(); setOpen(false); }}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, borderRadius: 999, color: T.dim, flexShrink: 0 }}>
            ×
          </button>
        )}
        <span style={{ display: 'inline-flex', color: T.dim, transform: 'rotate(90deg)' }}><ChevronIcon className="size-2.5" /></span>
      </div>

      {open && at && (
        <div style={{
          position: 'absolute', insetInlineStart: 0, zIndex: 60, width: '100%', minWidth: 220,
          ...(at.down ? { top: 36 } : { bottom: 38 }),
          background: T.white, borderRadius: 10, boxShadow: '0 5px 18px rgba(0,0,0,0.18)', padding: 8,
          maxHeight: at.maxHeight, display: 'flex', flexDirection: 'column',
        }}>
          {searchable && (
            <div style={{ display: 'flex', alignItems: 'center', height: 32, borderRadius: 10, border: `1px solid ${T.accent}`, paddingInline: 10, gap: 6 }}>
              <input
                autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
                style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', fontSize: 12, color: T.ink, background: 'transparent' }}
              />
              <span style={{ display: 'inline-flex', color: T.dim }}><SearchIcon className="size-3" /></span>
            </div>
          )}
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', marginTop: searchable ? 8 : 0 }}>
            {shown.length === 0 && <p style={{ fontSize: 12, color: T.dim, padding: '8px 6px' }}>—</p>}
            {shown.map((option) => {
              const active = option.key === value;
              return (
                <button key={option.key} type="button" onClick={() => { onChange(option.key); setOpen(false); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'start',
                    padding: '6px 10px', borderRadius: 10, fontSize: 12, fontWeight: 500, color: T.ink,
                    border: `1px solid ${active ? T.accent : 'transparent'}`, background: T.white,
                  }}>
                  <span style={{ flex: 1, minWidth: 0 }}>{option.label}</span>
                  {active && <span style={{ display: 'inline-flex', color: T.accent }}><CheckIcon className="size-3" /></span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** A check box as the reference draws it: 16px, 1px border, 3.5px radius, drawn by hand. */
export function Check({ checked, onChange, label, disabled }: {
  checked: boolean; onChange: (next: boolean) => void; label?: ReactNode; disabled?: boolean;
}) {
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: disabled ? 'default' : 'pointer', fontSize: 12, color: T.ink, opacity: disabled ? 0.55 : 1 }}>
      <span style={{
        display: 'grid', placeItems: 'center', width: 16, height: 16, borderRadius: 3.5,
        border: `1px solid ${checked ? T.accent : T.line}`, background: checked ? T.accent : T.white,
      }}>
        {checked && <CheckIcon className="size-2.5" />}
      </span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="sr-only" />
      {label}
    </label>
  );
}

/** The modal frame: 56px header with the icon on the far side, the title, the × on the other. */
export function ModalShell({ open, title, width, children, footer, onClose, icon }: {
  open: boolean;
  title: string;
  width: number;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  icon?: ReactNode;
}) {
  // How tall a dialog may get: most of a desktop screen, all but a margin of a phone's. It is a ceiling,
  // not a height - a dialog is as tall as what it holds, and centres in the screen.
  const wide = useMedia('(min-width: 640px)');
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 2100, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,0.35)' }}
      onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}
        style={{
          display: 'flex', flexDirection: 'column', width,
          maxWidth: 'calc(100vw - 16px)', maxHeight: wide ? '85dvh' : 'calc(100dvh - 32px)',
          background: T.white, borderRadius: 16, boxShadow: '0 5px 12px rgba(0,0,0,0.3)', overflow: 'hidden', fontFamily: T.font,
        }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 56, padding: 16, borderBottom: `1px solid ${T.line}` }}>
          {icon}
          <span style={{ flex: 1, fontSize: 16, fontWeight: 600, color: T.ink, paddingInlineStart: 8 }}>{title}</span>
          <button type="button" onClick={onClose} aria-label="إغلاق"
            style={{ display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: 8, border: `1px solid ${T.line}`, background: T.white, color: T.dim }}>
            <CloseIcon className="size-3.5" />
          </button>
        </div>
        <div style={{ minHeight: 0, flex: 1, overflowY: 'auto' }}>{children}</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 8, height: 70, padding: '12px 16px 16px 12px' }}>
          {footer}
        </div>
      </div>
    </div>
  );
}

/** The three footer buttons, in the reference's order: create, cancel, save. */
/**
 * The command and report dialogs' footer.
 *
 * Order follows the rule the whole app uses now: the action that commits comes first and the cancel
 * after it, each at its own end of the row, so the sides mirror with the reading direction - «حفظ» far
 * right in Arabic, far left in English. The create button, when a dialog has one, sits beside save.
 *
 * It is the same rule `FormActions` (components/ui/form.tsx) implements for the forms that have moved
 * onto react-hook-form; these four dialogs keep their own inline styling here, and merging the two into
 * one component is the next small step rather than a silent rewrite of their look.
 */
export function FooterButtons({ onCreate, onCancel, onSave, createLabel, cancelLabel, saveLabel, busy, disabled }: {
  onCreate?: () => void; onCancel: () => void; onSave: () => void;
  /** Only read when `onCreate` is given: the create button is not drawn without a handler. */
  createLabel?: string; cancelLabel: string; saveLabel: string; busy?: 'create' | 'save' | null;
  /** The form is not filled in yet: the save button says so instead of refusing after the click. */
  disabled?: boolean;
}) {
  const base = { height: 34, padding: '0 18px', borderRadius: 8, fontSize: 14, fontWeight: 500, fontFamily: T.font } as const;
  return (
    <div className="flex w-full items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onSave} disabled={!!busy || disabled}
          style={{ ...base, border: `1px solid ${T.accent}`, background: T.accent, color: T.white, opacity: busy ? 0.7 : disabled ? 0.5 : 1 }}>
          {busy === 'save' ? <span className="mx-auto block h-2.5 w-16 animate-pulse rounded bg-white/60" aria-hidden /> : saveLabel}
        </button>
        {onCreate && (
          <button type="button" onClick={onCreate} disabled={!!busy}
            style={{ ...base, border: `1px solid ${T.line}`, background: T.white, color: T.dim, opacity: busy ? 0.6 : 1 }}>
            {busy === 'create' ? 'توليد' : createLabel}
          </button>
        )}
      </div>
      <button type="button" onClick={onCancel} disabled={!!busy}
        style={{ ...base, border: `1px solid ${T.accent}`, background: T.white, color: T.accent }}>
        {cancelLabel}
      </button>
    </div>
  );
}
