'use client';
import Link from 'next/link';
import { createPortal } from 'react-dom';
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
  /** A destructive command, drawn in the danger colour the platform uses for «حذف». */
  danger?: boolean;
}

/**
 * The three-dot menu on a row. It opens in place, closes on an outside click or Escape,
 * and marks the entries whose screen does not exist yet instead of pretending they work.
 */
const MENU_WIDTH = 182;
const ITEM_HEIGHT = 34;
const GAP = 4;

export function RowMenu({ label, soonLabel, items, className = '', triggerClassName, iconClassName }: { label: string; soonLabel: string; items: MenuAction[]; className?: string;
  /** A tighter trigger for the table's 31px rows, where the platform draws a bare 12px mark. */
  triggerClassName?: string; iconClassName?: string }) {
  const [open, setOpen] = useState(false);
  /** Where the menu sits, worked out from the button so it never leaves the screen. */
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** The menu itself, which lives on the body rather than inside the row. */
  const menu = useRef<HTMLDivElement>(null);

  const place = () => {
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    const height = items.length * ITEM_HEIGHT + 8;
    const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
    // In Arabic the menu hangs to the left of the button, on its own right edge; the other way round in English.
    let left = rtl ? r.right - MENU_WIDTH : r.left;
    left = Math.max(8, Math.min(left, window.innerWidth - MENU_WIDTH - 8));
    // Below the button when there is room, above it when the row is near the bottom of the screen.
    const top = r.bottom + height + GAP <= window.innerHeight - 8 ? r.bottom + GAP : Math.max(8, r.top - height - GAP);
    setPos({ top, left });
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !menu.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const rowClass = 'flex h-[34px] w-full items-center gap-1.5 rounded-lg px-2 text-start text-[12px] text-ink transition hover:bg-shell-2';
  // A fixed 16px column holds every glyph, so they all sit on one line however long the label is.
  const glyph = (key?: MenuIconKey, danger?: boolean) => {
    const Glyph = key ? MENU_ICONS[key] : null;
    return (
      <span className={`grid w-4 shrink-0 place-items-center ${danger ? 'text-danger' : ''}`}>
        {Glyph ? <Glyph className={`size-3 ${danger ? '' : 'text-ink-dim'}`} /> : null}
      </span>
    );
  };
  // The label takes the room that is left and ends in an ellipsis, so the chip always keeps its own place beside it.
  const text = (label: string) => <span className="min-w-0 flex-1 truncate">{label}</span>;
  const soonBadge = <span className="ms-1 shrink-0 rounded-full bg-shell-3 px-1 py-0.5 text-[8.5px] font-semibold text-ink-dim">{soonLabel}</span>;

  return (
    <div ref={box} className={`relative shrink-0 ${className}`}>
      <button ref={button} type="button" onClick={(e) => { e.stopPropagation(); if (!open) place(); setOpen((o) => !o); }}
        aria-label={label} title={label} aria-expanded={open} aria-haspopup="menu"
        className={triggerClassName ?? `grid size-7 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-3 hover:text-ink ${open ? 'bg-shell-3 text-ink' : ''}`}>
        <KebabIcon className={iconClassName ?? 'size-3.5'} />
      </button>
      {/* On the body, so the card, the panel and the map around the row can never clip it or stack over it. */}
      {open && pos && typeof document !== 'undefined' && createPortal((
        <div ref={menu} role="menu" aria-label={label} onClick={(e) => e.stopPropagation()}
          style={{ top: pos.top, left: pos.left, width: MENU_WIDTH }}
          className="fixed z-[22000] flex flex-col rounded-lg bg-shell p-1 shadow-lg ring-1 ring-line">
          {items.map((item) => item.soon ? (
            <span key={item.key} role="menuitem" aria-disabled="true"
              className="flex h-[34px] w-full cursor-not-allowed items-center gap-1.5 rounded-lg px-2 text-start text-[12px] text-ink-dim/60">
              {glyph(item.icon)}{text(item.label)}{soonBadge}
            </span>
          ) : item.href ? (
            <Link key={item.key} role="menuitem" href={item.href} onClick={() => setOpen(false)} className={rowClass}>
              {glyph(item.icon)}{text(item.label)}
            </Link>
          ) : (
            <button key={item.key} role="menuitem" type="button" onClick={(e) => { e.stopPropagation(); setOpen(false); item.onSelect?.(); }}
              className={`${rowClass} ${item.danger ? 'text-danger hover:bg-danger/5' : ''}`}>
              {glyph(item.icon, item.danger)}{text(item.label)}
            </button>
          ))}
        </div>
      ), document.body)}
    </div>
  );
}
