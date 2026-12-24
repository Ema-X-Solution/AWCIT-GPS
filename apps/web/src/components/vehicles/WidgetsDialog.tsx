'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n';
import { CloseIcon, WidgetsIcon } from '../ui/icons';

/** Every widget the platform lists, in its own order, right to left, row by row. */
export const WIDGET_KEYS = [
  'vehicle', 'sensors', 'maintenance',
  'streetview', 'location', 'cameras',
  'image', 'fuel', 'gprs',
  'recentEvents', 'driver', 'dailyStats',
  'dashCam',
] as const;
export type WidgetKey = (typeof WIDGET_KEYS)[number];

/** The four the strip opens with, as the reference does. */
export const DEFAULT_WIDGETS: WidgetKey[] = ['vehicle', 'sensors', 'maintenance', 'cameras'];

/** The ones this build can actually draw; the rest are listed as the reference lists them. */
export const BUILT_WIDGETS = new Set<string>(['vehicle', 'sensors', 'maintenance', 'cameras']);

export interface WidgetsState {
  enabled: boolean;
  isDefault: boolean;
  /** The boxes he ticked, in the order they sit on the grid. */
  picked: WidgetKey[];
  /** The grid's own order, which dragging the handles changes and the strip follows. */
  order: WidgetKey[];
}

export const WIDGETS_INITIAL: WidgetsState = {
  enabled: true, isDefault: true, picked: DEFAULT_WIDGETS, order: [...WIDGET_KEYS],
};

interface Props {
  open: boolean;
  value: WidgetsState;
  onSave: (next: WidgetsState) => void;
  onClose: () => void;
}

/** The reference's own tick: a 16px square that keeps its colour in both themes, with a white check. */
function Tick({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <span className="relative grid size-4 shrink-0 place-items-center">
      <input type="checkbox" checked={checked} onChange={onChange}
        className="size-4 cursor-pointer appearance-none rounded-[3.5px] border border-[#AAB3C0] bg-transparent checked:border-[#0AA5CA] checked:bg-[#0AA5CA]" />
      {checked && (
        <svg viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.4"
          strokeLinecap="round" strokeLinejoin="round"
          className="pointer-events-none absolute size-3 text-white">
          <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
        </svg>
      )}
    </span>
  );
}

/** The six-dot grip the reference puts at the outer edge of every box. */
function GripIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 14 14" aria-hidden className={className} fill="currentColor">
      <circle cx="5" cy="3.5" r="1.15" /><circle cx="9" cy="3.5" r="1.15" />
      <circle cx="5" cy="7" r="1.15" /><circle cx="9" cy="7" r="1.15" />
      <circle cx="5" cy="10.5" r="1.15" /><circle cx="9" cy="10.5" r="1.15" />
    </svg>
  );
}

/**
 * The widget apps dialog, to the reference's own numbers: a 690x474 card, a 56 header with the
 * widget icon at its right and the close at its left, a 348 body whose two boxes stand one above the
 * other at the right edge over a three-column grid of 40-tall boxes 8 apart, and a 70 footer with the
 * filled save and the outlined cancel. The grip at each box's outer edge reorders the grid, and the
 * strip follows that order. Nothing is saved until حفظ: إلغاء throws the draft away.
 */
export function WidgetsDialog({ open, value, onSave, onClose }: Props) {
  const t = useT();
  const [draft, setDraft] = useState<WidgetsState>(value);
  const [dragKey, setDragKey] = useState<WidgetKey | null>(null);
  useEffect(() => { if (open) { setDraft(value); setDragKey(null); } }, [open, value]);
  if (!open || typeof document === 'undefined') return null;

  const labels = t.widgets as unknown as Record<string, string>;
  /** The reference names the camera box by the device, while the card it draws says cameras. */
  const boxLabel = (key: WidgetKey) => (key === 'cameras' ? labels.deviceCamera : labels[key]) ?? key;
  const order = draft.order.length ? draft.order : [...WIDGET_KEYS];

  // Ticking a box is the operator choosing his own set, so it also releases افتراضي: with it still
  // ticked the grid is ignored and the strip keeps the reference's four, which reads as a save that
  // did nothing.
  const toggle = (key: WidgetKey) => setDraft((d) => ({
    ...d,
    isDefault: false,
    picked: d.picked.includes(key) ? d.picked.filter((k) => k !== key) : [...d.picked, key],
  }));

  const drop = (target: WidgetKey) => setDraft((d) => {
    const from = order.indexOf(dragKey as WidgetKey);
    const to = order.indexOf(target);
    if (from < 0 || to < 0 || from === to) return d;
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, dragKey as WidgetKey);
    return { ...d, order: next };
  });

  /** What gets stored is the grid's order, cut down to the boxes that are ticked. */
  const save = () => onSave({ ...draft, order, picked: order.filter((k) => draft.picked.includes(k)) });

  // Through the body, on the app's dialog layer: the map screen makes its own stacking context, so a
  // dialog drawn inside it sits under the header, the rail and the toasts whatever its z-index says.
  // Modal and Popover already work this way; this one was left inside the map.
  const dialog = (
    <div className="fixed inset-0 z-[20000] grid place-items-center bg-black/30"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t.widgets.apps}
        className="flex h-[474px] w-[690px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)] max-md:h-auto max-md:max-h-[calc(100dvh-2rem)] max-md:overflow-y-auto">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-[#DDE3E8] px-4">
          <WidgetsIcon className="size-4 shrink-0 text-brand" />
          <h2 className="flex-1 text-start text-[16px] font-medium text-[color:var(--strip-ink)]">{t.widgets.apps}</h2>
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="grid size-8 shrink-0 place-items-center rounded-[8px] text-[#6B7485] transition hover:bg-shell-2">
            <CloseIcon className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-5 max-md:overflow-visible max-md:pb-4">
          <div className="flex flex-col items-start gap-3">
            <label className="flex h-[21px] cursor-pointer items-center gap-2 text-[12px] text-[color:var(--strip-ink)]">
              <Tick checked={draft.isDefault} onChange={() => setDraft({ ...draft, isDefault: !draft.isDefault })} />
              {labels.defaultSet}
            </label>
            <label className="flex h-[21px] cursor-pointer items-center gap-2 text-[12px] text-[color:var(--strip-ink)]">
              <Tick checked={draft.enabled} onChange={() => setDraft({ ...draft, enabled: !draft.enabled })} />
              {labels.enable}
            </label>
          </div>

          {/* The reference fades the whole grid while افتراضي is ticked, at half opacity, and the boxes
              stay usable underneath it; untick it and the grid comes back to full strength. */}
          <div className={`mt-[26px] transition-opacity ${draft.isDefault ? 'opacity-50' : 'opacity-100'}`}>
          {/* Two boxes to a row on a phone: at 366 wide a three-column grid leaves the label about
              thirty pixels and cuts every word in it to its first two letters. */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {order.map((key) => {
              const on = draft.picked.includes(key);
              return (
                <div key={key}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => drop(key)}
                  className={`flex h-10 items-center gap-2 rounded-[10px] border border-[#DDE3E8] bg-shell px-3 text-[12px] text-[color:var(--strip-ink)] max-sm:h-auto max-sm:min-h-[46px] max-sm:py-1.5 max-sm:text-[11px] ${dragKey === key ? 'opacity-50' : ''}`}>
                  <span draggable onDragStart={() => setDragKey(key)} onDragEnd={() => setDragKey(null)}
                    title={labels.apps} aria-hidden
                    className="shrink-0 cursor-grab text-[#AAB3C0] active:cursor-grabbing">
                    <GripIcon className="size-3.5" />
                  </span>
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <Tick checked={on} onChange={() => toggle(key)} />
                    <span className="min-w-0 flex-1 break-words text-start leading-tight">{boxLabel(key)}</span>
                  </label>
                </div>
              );
            })}
          </div>
          </div>
        </div>

        <footer className="flex h-[70px] shrink-0 items-center gap-2 border-t border-[#DDE3E8] px-5">
          <button type="button" onClick={save}
            className="h-[34px] rounded-[8px] bg-[#0AA5CA] px-4 text-[14px] font-medium text-white transition hover:brightness-95">
            {t.common.save}
          </button>
          <button type="button" onClick={onClose}
            className="h-[34px] rounded-[8px] border border-[#0AA5CA] px-4 text-[14px] font-medium text-[#0AA5CA] transition hover:bg-brand-soft">
            {t.common.cancel}
          </button>
        </footer>
      </div>
    </div>
  );
  return createPortal(dialog, document.body);
}
