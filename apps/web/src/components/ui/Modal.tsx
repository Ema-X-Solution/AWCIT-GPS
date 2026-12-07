'use client';
import { useEffect, useId } from 'react';
import { CloseIcon } from './icons';

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** Width of the panel; forms use the default, wide tables can ask for more. */
  width?: string;
  /** Spoken label of the close button. */
  closeLabel: string;
}

/** A light dialog over the whole app: dimmed backdrop, Escape or the backdrop closes it. */
export function Modal({ open, title, onClose, children, width = 'max-w-md', closeLabel }: Props) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = before; };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[2000] grid place-items-center bg-navy-950/55 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId}
        onMouseDown={(e) => e.stopPropagation()}
        className={`w-full ${width} max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-shell shadow-2xl ring-1 ring-line`}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-[15px] font-bold text-ink">{title}</h2>
          <button type="button" onClick={onClose} aria-label={closeLabel}
            className="grid size-7 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-4" />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}
