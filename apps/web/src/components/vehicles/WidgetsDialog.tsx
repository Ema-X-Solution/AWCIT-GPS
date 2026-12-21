'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { CloseIcon } from '../ui/icons';

/** Every widget the platform lists, in its own order, right to left, row by row. */
export const WIDGET_KEYS = [
  'vehicle', 'sensors', 'maintenance',
  'cameras', 'streetview', 'location',
  'deviceCamera', 'image', 'fuel',
  'gprs', 'recentEvents', 'driver',
  'dailyStats', 'dashCam',
] as const;
export type WidgetKey = (typeof WIDGET_KEYS)[number];

/** The four the strip opens with, as the reference does. */
export const DEFAULT_WIDGETS: WidgetKey[] = ['vehicle', 'sensors', 'maintenance', 'cameras'];

/** The ones this build can actually draw; the rest say so and stay still. */
export const BUILT_WIDGETS = new Set<string>(['vehicle', 'sensors', 'maintenance', 'cameras']);

export interface WidgetsState { enabled: boolean; isDefault: boolean; picked: WidgetKey[] }

export const WIDGETS_INITIAL: WidgetsState = { enabled: true, isDefault: true, picked: DEFAULT_WIDGETS };

interface Props {
  open: boolean;
  value: WidgetsState;
  onSave: (next: WidgetsState) => void;
  onClose: () => void;
}

/**
 * The widget apps dialog, to the reference's own numbers: a 690 card, a 56 header with the title and
 * a close button, the two switches above a three-column grid of 209x40 boxes, and a 70 footer with
 * the filled save and the outlined cancel. Nothing is saved until حفظ: إلغاء throws the draft away.
 */
export function WidgetsDialog({ open, value, onSave, onClose }: Props) {
  const t = useT();
  const [draft, setDraft] = useState<WidgetsState>(value);
  useEffect(() => { if (open) setDraft(value); }, [open, value]);
  if (!open) return null;

  const toggle = (key: WidgetKey) => setDraft((d) => ({
    ...d,
    picked: d.picked.includes(key) ? d.picked.filter((k) => k !== key) : [...d.picked, key],
  }));
  const labels = t.widgets as unknown as Record<string, string>;

  return (
    <div className="fixed inset-0 z-[3000] grid place-items-center bg-black/30"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={t.widgets.apps}
        className="w-[690px] max-w-[calc(100vw-24px)] overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
        <header className="flex h-14 items-center gap-3 border-b border-[#DDE3E8] px-4">
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="grid size-8 place-items-center rounded-[8px] text-ink-dim transition hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-4" />
          </button>
          <h2 className="flex-1 text-start text-[16px] font-semibold text-[color:var(--strip-ink)]">{t.widgets.apps}</h2>
        </header>

        <div className="px-4 py-3">
          <div className="mb-3 flex items-center justify-end gap-6 text-[13px] text-[color:var(--strip-ink)]">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={draft.isDefault} onChange={(e) => setDraft({ ...draft, isDefault: e.target.checked })}
                className="size-4 rounded-[3.5px] accent-[#0AA5CA]" />
              {labels.defaultSet}
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                className="size-4 rounded-[3.5px] accent-[#0AA5CA]" />
              {labels.enable}
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {WIDGET_KEYS.map((key) => {
              const built = BUILT_WIDGETS.has(key);
              return (
                <label key={key}
                  className={`flex h-10 items-center gap-2 rounded-[10px] border border-[#DDE3E8] px-3 text-[14px] text-[color:var(--strip-ink)] ${built ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
                  <input type="checkbox" checked={built && draft.picked.includes(key)} disabled={!built} onChange={() => toggle(key)}
                    className="size-4 shrink-0 rounded-[3.5px] accent-[#0AA5CA]" />
                  <span className="min-w-0 flex-1 truncate text-start">{labels[key] ?? key}</span>
                  {built
                    ? <span aria-hidden className="shrink-0 text-[13px] leading-none text-ink-dim/50">⠿</span>
                    : <span className="shrink-0 rounded-full bg-shell-3 px-1.5 py-0.5 text-[9px] font-semibold text-ink-dim">{t.nav.soon}</span>}
                </label>
              );
            })}
          </div>
        </div>

        <footer className="flex h-[70px] items-center gap-2 border-t border-[#DDE3E8] px-4">
          <button type="button" onClick={() => onSave(draft)}
            className="h-[34px] rounded-[8px] bg-[#0AA5CA] px-4 text-[14px] font-medium text-white transition hover:brightness-95">
            {t.common.save}
          </button>
          <button type="button" onClick={onClose}
            className="h-[34px] rounded-[8px] border border-[#DDE3E8] px-4 text-[14px] font-medium text-[color:var(--strip-ink)] transition hover:bg-shell-2">
            {t.common.cancel}
          </button>
        </footer>
      </div>
    </div>
  );
}
