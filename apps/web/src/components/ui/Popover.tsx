'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useDismissable } from '@/lib/use-dismissable';

interface Props {
  open: boolean;
  onClose: () => void;
  /** The button the panel hangs off. */
  anchor: RefObject<HTMLElement | null>;
  label: string;
  width?: number;
  children: React.ReactNode;
}

/**
 * A panel that floats over the screen beside its button. It is placed against the viewport
 * rather than the button, so a panel opened inside a rounded, scrolling card is never clipped
 * by it, and it follows the reading direction: under the button, aligned to its start edge.
 */
export function Popover({ open, onClose, anchor, label, width = 420, children }: Props) {
  const box = useDismissable<HTMLDivElement>(open, onClose, anchor);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      const rtl = getComputedStyle(document.documentElement).direction === 'rtl';
      const left = rtl ? rect.right - width : rect.left;
      setPos({ top: rect.bottom + 6, left: Math.min(Math.max(8, left), Math.max(8, window.innerWidth - width - 8)) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, anchor, width]);

  if (!open || !pos) return null;
  return (
    <div ref={box} role="dialog" aria-label={label} style={{ top: pos.top, left: pos.left, width }}
      className="fixed z-[2000] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-shell shadow-2xl ring-1 ring-line">
      {children}
    </div>
  );
}
