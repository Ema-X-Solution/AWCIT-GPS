'use client';
import { useEffect, useId } from 'react';
import { createPortal } from 'react-dom';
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
  /**
   * The frame the platform AWCIT compares with draws its object form in: a 56px header with a 16px
   * title and a 32px close button, no padding of its own around the body (the form supplies it), and
   * a 16px radius. Everything else keeps the lighter default frame.
   */
  frame?: 'default' | 'form';
  /**
   * The object form drawn the way the platform AWCIT compares with draws it: a 52px header and the
   * close button in its own bordered square. Opt-in, so the other forms keep the lighter frame.
   */
  variant?: 'object';
  /** The small glyph the form frame shows beside the title. */
  headerIcon?: React.ReactNode;
}

/** A light dialog over the whole app: dimmed backdrop, Escape or the backdrop closes it. */
export function Modal({ open, title, onClose, children, width = 'max-w-md', closeLabel, frame = 'default', variant, headerIcon }: Props) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = before; };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;
  const form = frame === 'form';
  const object = form && variant === 'object';
  // Through the body, on the app's highest layer: an ancestor that makes its own stacking context
  // (the map screen does) can no longer keep a dialog behind the header, a menu or a map control.
  const dialog = (
    <div className="fixed inset-0 z-[20000] grid place-items-center bg-navy-950/55 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId}
        onMouseDown={(e) => e.stopPropagation()}
        className={`w-full ${width} max-h-[calc(100dvh-2rem)] rounded-2xl bg-shell shadow-2xl ring-1 ring-line ${form ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'}`}>
        <div className={form
          ? `${object ? 'h-[52px] px-3.5' : 'h-14 px-4'} flex items-center gap-2`
          : 'flex items-center gap-2 border-b border-line px-4 py-3'}>
          {headerIcon && <span className="shrink-0">{headerIcon}</span>}
          <h2 id={titleId} className={`min-w-0 flex-1 truncate ${form ? `${object ? 'text-[14px]' : 'text-[16px]'} font-semibold` : 'text-[15px] font-bold'} text-ink`}>{title}</h2>
          <button type="button" onClick={onClose} aria-label={closeLabel}
            className={`grid shrink-0 place-items-center text-ink-dim hover:text-ink ${object
              ? 'size-[26px] rounded-md border border-line hover:bg-shell-2'
              : form ? 'size-8 rounded-lg hover:bg-shell-2' : 'size-7 rounded-lg hover:bg-shell-2'}`}>
            <CloseIcon className={form ? 'size-[18px]' : 'size-4'} />
          </button>
        </div>
        <div className={form ? 'flex min-h-0 flex-1 flex-col' : 'p-4'}>{children}</div>
      </div>
    </div>
  );
  return createPortal(dialog, document.body);
}
