'use client';
import { useState } from 'react';
import { useT } from '@/lib/i18n';
import { CloseIcon } from '../../ui/icons';
import { NumberRange } from '../../ui/NumberRange';
import { EMPTY_FILTER, VehicleFilter } from './vehicleFilter';
import { StatusMultiSelect } from './StatusMultiSelect';

interface Props {
  /** The filter in force; the panel opens on it, as the platform does. */
  filter: VehicleFilter;
  onApply: (next: VehicleFilter) => void;
  onClose: () => void;
}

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
 * The filter panel, laid out the way the platform's "منقي" is: the two scope switches, the
 * ten statuses in a two-column grid, the last-contact range in seconds, then clean / cancel /
 * apply. Choices stay a draft until apply, so closing the panel never changes the screen.
 */
export function VehicleFilterPanel({ filter, onApply, onClose }: Props) {
  const t = useT();
  const [draft, setDraft] = useState<VehicleFilter>(filter);
  const patch = (next: Partial<VehicleFilter>) => setDraft((d) => ({ ...d, ...next }));
  const setRange = ({ from, to }: { from: string; to: string }) =>
    patch({ seenFrom: from === '' ? null : Number(from), seenTo: to === '' ? null : Number(to) });

  const clean = () => {
    // Cleaning drops the conditions but keeps the two view switches where the user put them.
    const next = { ...EMPTY_FILTER, inList: draft.inList, onMap: draft.onMap };
    setDraft(next);
    onApply(next);
  };

  return (
    <div>
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="min-w-0 flex-1 text-[15px] font-bold text-ink">{t.filter.title}</h2>
        <button type="button" onClick={onClose} aria-label={t.common.close}
          className="grid size-7 shrink-0 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
          <CloseIcon className="size-4" />
        </button>
      </div>

      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Scope label={t.filter.inList} checked={draft.inList} onChange={(inList) => patch({ inList })} />
          <Scope label={t.filter.onMap} checked={draft.onMap} onChange={(onMap) => patch({ onMap })} />
        </div>

        <div className="rounded-xl border border-line p-3">
          <div className="mb-2 text-[12px] font-semibold text-ink-dim">{t.filter.chooseState}</div>
          <StatusMultiSelect value={draft.states} onChange={(states) => patch({ states })} />
        </div>

        <div>
          <div className="mb-1.5 text-[12px] font-semibold text-ink-dim">{t.filter.lastSeen}</div>
          <NumberRange
            from={draft.seenFrom === null ? '' : String(draft.seenFrom)}
            to={draft.seenTo === null ? '' : String(draft.seenTo)}
            onChange={setRange}
            fromLabel={t.filter.from}
            toLabel={t.filter.to}
            unit={t.filter.unit}
            unitLabel={t.filter.lastSeen}
          />
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-line px-4 py-3">
        <button type="button" onClick={clean}
          className="rounded-lg border border-line px-4 py-2 text-[12.5px] font-semibold text-ink transition hover:bg-shell-2">
          {t.filter.clean}
        </button>
        <button type="button" onClick={onClose}
          className="ms-auto rounded-lg border border-line px-4 py-2 text-[12.5px] font-semibold text-ink transition hover:bg-shell-2">
          {t.common.cancel}
        </button>
        <button type="button" onClick={() => onApply(draft)}
          className="rounded-lg bg-brand px-5 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong">
          {t.filter.apply}
        </button>
      </div>
    </div>
  );
}
