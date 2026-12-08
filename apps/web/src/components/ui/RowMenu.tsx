'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { KebabIcon } from './icons';
import { MENU_ICONS, type MenuIconKey } from './menu-icons';

export interface MenuAction {
  key: string;
  label: string;
  /** A screen that exists opens; an action runs in place. */
  href?: string;
  onSelect?: () => void;
  /** Not built yet: shown, marked with the "soon" chip, and not clickable. */
  soon?: boolean;
  /** The command's glyph, from the shared map. */
  icon?: MenuIconKey;
}

/**
 * The three-dot menu on a row. It opens in place, closes on an outside click or Escape,
 * and marks the entries whose screen does not exist yet instead of pretending they work.
 */
export function RowMenu({ label, soonLabel, items, className = '' }: { label: string; soonLabel: string; items: MenuAction[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const rowClass = 'flex h-[34px] items-center gap-1.5 rounded-lg px-2 text-start text-[12px] text-ink transition hover:bg-shell-2';
  // A fixed 16px column holds every glyph, so they all sit on one line however long the label is.
  const glyph = (key?: MenuIconKey) => {
    const Glyph = key ? MENU_ICONS[key] : null;
    return (
      <span className="grid w-4 shrink-0 place-items-center">
        {Glyph ? <Glyph className="size-3 text-ink-dim" /> : null}
      </span>
    );
  };
  const soonBadge = <span className="shrink-0 rounded-full bg-shell-3 px-1 py-0.5 text-[8.5px] font-semibold text-ink-dim">{soonLabel}</span>;

  return (
    <div ref={box} className={`relative shrink-0 ${className}`}>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        aria-label={label} title={label} aria-expanded={open} aria-haspopup="menu"
        className={`grid size-7 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-3 hover:text-ink ${open ? 'bg-shell-3 text-ink' : ''}`}>
        <KebabIcon className="size-3.5" />
      </button>
      {open && (
        <div role="menu" aria-label={label} onClick={(e) => e.stopPropagation()}
          className="absolute end-0 top-full z-40 mt-1 flex min-w-[162px] flex-col whitespace-nowrap rounded-lg bg-shell p-1 shadow-lg">
          {items.map((item) => item.soon ? (
            <span key={item.key} role="menuitem" aria-disabled="true"
              className="flex h-[34px] cursor-not-allowed items-center gap-1.5 rounded-lg px-2 text-start text-[12px] text-ink-dim/60">
              {glyph(item.icon)}{item.label}{soonBadge}
            </span>
          ) : item.href ? (
            <Link key={item.key} role="menuitem" href={item.href} onClick={() => setOpen(false)} className={rowClass}>
              {glyph(item.icon)}{item.label}
            </Link>
          ) : (
            <button key={item.key} role="menuitem" type="button" onClick={(e) => { e.stopPropagation(); setOpen(false); item.onSelect?.(); }} className={rowClass}>
              {glyph(item.icon)}{item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
