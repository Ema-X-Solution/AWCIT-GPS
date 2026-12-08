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

  const rowClass = 'flex items-center gap-2 rounded-lg px-2.5 py-2 text-start text-[12.5px] text-ink transition hover:bg-shell-2';
  // The glyph sits at the far end of the row, like the platform's own menus.
  const glyph = (key?: MenuIconKey) => {
    if (!key) return null;
    const Glyph = MENU_ICONS[key];
    return <Glyph className="ms-auto size-4 shrink-0 text-ink-dim" />;
  };
  const soonBadge = <span className="ms-auto shrink-0 rounded-full bg-shell-3 px-1.5 py-0.5 text-[9.5px] font-semibold text-ink-dim">{soonLabel}</span>;

  return (
    <div ref={box} className={`relative shrink-0 ${className}`}>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        aria-label={label} title={label} aria-expanded={open} aria-haspopup="menu"
        className={`grid size-7 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-3 hover:text-ink ${open ? 'bg-shell-3 text-ink' : ''}`}>
        <KebabIcon className="size-4" />
      </button>
      {open && (
        <div role="menu" aria-label={label} onClick={(e) => e.stopPropagation()}
          className="absolute end-0 top-full z-40 mt-1 flex w-56 flex-col gap-0.5 rounded-xl bg-shell p-1.5 shadow-2xl ring-1 ring-line">
          {items.map((item) => item.soon ? (
            <span key={item.key} role="menuitem" aria-disabled="true"
              className="flex cursor-not-allowed items-center gap-2 rounded-lg px-2.5 py-2 text-start text-[12.5px] text-ink-dim/60">
              {item.label}{soonBadge}{glyph(item.icon)}
            </span>
          ) : item.href ? (
            <Link key={item.key} role="menuitem" href={item.href} onClick={() => setOpen(false)} className={rowClass}>
              {item.label}{glyph(item.icon)}
            </Link>
          ) : (
            <button key={item.key} role="menuitem" type="button" onClick={(e) => { e.stopPropagation(); setOpen(false); item.onSelect?.(); }} className={rowClass}>
              {item.label}{glyph(item.icon)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
