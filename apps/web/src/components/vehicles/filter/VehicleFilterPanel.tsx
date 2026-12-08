'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { CloseIcon, FunnelIcon } from '../../ui/icons';
import { LastSeenFields } from '../../ui/LastSeenFields';
import { EMPTY_FILTER, VehicleFilter } from './vehicleFilter';
import { StatusMultiSelect } from './StatusMultiSelect';

interface Props {
  /** The filter in force; the panel opens on it, as the platform does. */
  filter: VehicleFilter;
  onApply: (next: VehicleFilter) => void;
  onClose: () => void;
}

/** The platform's own accent, used on the footer's two buttons. */
const ACCENT = '#0AA5CA';
const HAIRLINE = '#DDE3E8';

/** One of the two switches at the top of the panel. */
function Scope({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-[15px] rounded" />
      {label}
    </label>
  );
}

/**
 * The filter dialog, to the platform's own numbers: 690x564 in the middle of the screen over a
 * 45% black backdrop, a 56px header carrying the title, the funnel and the close, the ten statuses
 * in two columns with a search and the two select links, the two last-contact boxes, and the
 * footer's clean / cancel / apply. Choices stay a draft until apply, so closing never changes the
 * screen.
 */
export function VehicleFilterPanel({ filter, onApply, onClose }: Props) {
  const t = useT();
  const [draft, setDraft] = useState<VehicleFilter>(filter);
  const patch = (next: Partial<VehicleFilter>) => setDraft((d) => ({ ...d, ...next }));
  const setLastSeen = ({ online, offline }: { online: string; offline: string }) =>
    patch({ online: online === '' ? null : Number(online), offline: offline === '' ? null : Number(offline) });

  const clean = () => {
    // Cleaning drops the conditions but keeps the two view switches where the user put them.
    const next = { ...EMPTY_FILTER, inList: draft.inList, onMap: draft.onMap };
    setDraft(next);
    onApply(next);
  };

  // Escape closes it, as any dialog should.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[2000] grid place-items-center bg-[rgba(0,0,0,0.45)] p-4" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t.filter.title}
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-[564px] w-[690px] max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[16px] bg-shell shadow-[0_2px_4px_rgba(0,0,0,0.08),0_5px_12px_rgba(0,0,0,0.3),0_10px_30px_rgba(48,49,61,0.14)]">

        <div className="flex h-14 shrink-0 items-center gap-2 px-5" style={{ borderBottom: `1px solid ${HAIRLINE}` }}>
          <h2 className="text-[15px] font-bold text-ink">{t.filter.title}</h2>
          <FunnelIcon className="size-4 text-brand" />
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="ms-auto grid size-8 shrink-0 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <div className="flex flex-wrap items-center justify-start gap-x-6 gap-y-2">
            <Scope label={t.filter.inList} checked={draft.inList} onChange={(inList) => patch({ inList })} />
            <Scope label={t.filter.onMap} checked={draft.onMap} onChange={(onMap) => patch({ onMap })} />
          </div>

          <StatusMultiSelect value={draft.states} onChange={(states) => patch({ states })} />

          <div>
            <LastSeenFields
              online={draft.online === null ? '' : String(draft.online)}
              offline={draft.offline === null ? '' : String(draft.offline)}
              onChange={setLastSeen}
              onlineLabel={t.filter.lastSeen}
              offlineLabel={t.filter.to}
              placeholder={t.filter.unit}
              ariaLabel={t.filter.lastSeen}
            />
          </div>
        </div>

        <div className="flex h-[70px] shrink-0 items-center gap-2 px-5" style={{ borderTop: `1px solid ${HAIRLINE}` }}>
          <button type="button" onClick={clean}
            className="h-[34px] rounded-[8px] px-[18px] text-[14px] font-semibold text-[#6B7485] transition hover:bg-shell-2">
            {t.filter.clean}
          </button>
          <button type="button" onClick={onClose}
            className="h-[34px] rounded-[8px] border bg-white px-[18px] text-[14px] font-semibold transition hover:bg-[#f2fbfe]"
            style={{ borderColor: ACCENT, color: ACCENT }}>
            {t.filter.cancel}
          </button>
          <button type="button" onClick={() => onApply(draft)}
            className="h-[34px] rounded-[8px] px-[18px] text-[14px] font-bold text-white transition hover:brightness-95"
            style={{ backgroundColor: ACCENT }}>
            {t.filter.apply}
          </button>
        </div>
      </div>
    </div>
  );
}
