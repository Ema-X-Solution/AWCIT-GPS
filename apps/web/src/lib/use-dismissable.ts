'use client';
import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

/**
 * One place for "an open panel closes on an outside click or Escape".
 * The trigger itself is passed as `ignore`, so clicking it toggles the panel
 * instead of closing and immediately reopening it.
 */
export function useDismissable<T extends HTMLElement>(open: boolean, onClose: () => void, ignore?: RefObject<HTMLElement | null>) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || ignore?.current?.contains(target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, onClose, ignore]);
  return ref;
}
