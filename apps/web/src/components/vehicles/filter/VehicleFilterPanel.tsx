'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { CloseIcon, FunnelIcon } from '../../ui/icons';
import { LastSeenFields } from '../../ui/LastSeenFields';
import type { VehicleGroup } from '@/lib/use-groups';
import { EMPTY_FILTER, VehicleFilter } from './vehicleFilter';
import { StatusMultiSelect } from './StatusMultiSelect';

interface Props {
  /** The filter in force; the panel opens on it, as the platform does. */
  filter: VehicleFilter;
  groups: VehicleGroup[];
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
 * ten statuses in a two-column grid, the two last-contact boxes in minutes, then clean / cancel /
 * apply. Choices stay a draft until apply, so closing the panel never changes the screen.
 */
export function VehicleFilterPanel({ filter, groups, onApply, onClose }: Props) {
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

  // Escape closes it, as any dialog should; the backdrop stays clear, the way the platform's is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[2000]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t.filter.title}
        onMouseDown={(e) => e.stopPropagation()}
        className="absolute left-1/2 top-[28px] w-[690px] max-w-[calc(100vw-1rem)] -translate-x-1/2 overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
        <div className="flex h-14 items-center gap-2 border-b border-line px-5">
          <h2 className="text-[15px] font-bold text-ink">{t.filter.title}</h2>
          <FunnelIcon className="size-4 text-brand" />
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="ms-auto grid size-8 shrink-0 place-items-center rounded-lg border border-line text-ink-dim transition hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div className="max-h-[438px] space-y-2.5 overflow-y-auto px-5 py-3">
        <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2">
          <Scope label={t.filter.inList} checked={draft.inList} onChange={(inList) => patch({ inList })} />
          <Scope label={t.filter.onMap} checked={draft.onMap} onChange={(onMap) => patch({ onMap })} />
        </div>

        <div className="text-[12.5px] text-ink-dim">{t.filter.chooseState}</div>
        <div className="h-[225px] overflow-y-auto rounded-xl border border-line">
          <StatusMultiSelect value={draft.states} onChange={(states) => patch({ states })} />
        </div>

        <label className="block">
          <span className="mb-1.5 block text-[12px] font-semibold text-ink-dim">{t.filter.group}</span>
          <select value={draft.group ?? ''} onChange={(e) => patch({ group: e.target.value === '' ? null : e.target.value })}
            className="h-9 w-full rounded-lg bg-shell-2 px-2.5 text-[12.5px] text-ink outline-none ring-1 ring-transparent focus:bg-shell focus:ring-brand">
            <option value="">{t.filter.allGroups}</option>
            <option value="none">{t.filter.noGroup}</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>

        <div>
          <div className="mb-1.5 text-[12px] font-semibold text-ink-dim">{t.filter.lastSeen}</div>
          <LastSeenFields
            online={draft.online === null ? '' : String(draft.online)}
            offline={draft.offline === null ? '' : String(draft.offline)}
            onChange={setLastSeen}
            onlineLabel={t.filter.from}
            offlineLabel={t.filter.to}
            placeholder={t.filter.unit}
            ariaLabel={t.filter.lastSeen}
          />
        </div>
      </div>

        <div className="flex h-[70px] items-center gap-2 border-t border-line px-5">
          <button type="button" onClick={clean}
            className="h-[34px] rounded-[8px] px-[18px] text-[14px] font-semibold text-ink transition hover:bg-shell-2">
            {t.filter.clean}
          </button>
          <button type="button" onClick={onClose}
            className="h-[34px] rounded-[8px] border border-line bg-shell px-[18px] text-[14px] font-semibold text-ink transition hover:bg-shell-2">
            {t.common.cancel}
          </button>
          <button type="button" onClick={() => onApply(draft)}
            className="h-[34px] rounded-[8px] bg-brand px-[18px] text-[14px] font-bold text-white transition hover:bg-brand-strong">
            {t.filter.apply}
          </button>
        </div>
      </div>
    </div>
  );
}
