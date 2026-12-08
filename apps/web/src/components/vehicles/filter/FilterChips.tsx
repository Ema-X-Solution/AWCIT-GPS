'use client';
import { useT } from '@/lib/i18n';
import { CloseIcon } from '../../ui/icons';
import { VehicleFilter } from './vehicleFilter';

interface Props {
  filter: VehicleFilter;
  onChange: (next: VehicleFilter) => void;
}

/** The applied conditions as chips under the toolbar; each one comes off on its own. */
export function FilterChips({ filter, onChange }: Props) {
  const t = useT();
  const chips: { key: string; label: string; next: VehicleFilter }[] = filter.states.map((state) => ({
    key: `state-${state}`,
    label: t.filter.states[state],
    next: { ...filter, states: filter.states.filter((s) => s !== state) },
  }));

  if (filter.online !== null || filter.offline !== null) {
    const parts: string[] = [];
    if (filter.online !== null) parts.push(`${t.filter.from} ${filter.online}`);
    if (filter.offline !== null) parts.push(`${t.filter.to} ${filter.offline}`);
    chips.push({
      key: 'lastSeen',
      // The separator follows the screen's direction, so the English chip never shows an Arabic comma.
      label: `${t.filter.lastSeen}: ${parts.join(document.documentElement.dir === 'rtl' ? '، ' : ', ')}`,
      next: { ...filter, online: null, offline: null },
    });
  }
  if (filter.group) {
    chips.push({ key: 'group', label: filter.group === 'none' ? t.filter.noGroup : t.filter.group, next: { ...filter, group: null } });
  }
  if (filter.q) {
    chips.push({ key: 'q', label: `"${filter.q}"`, next: { ...filter, q: '' } });
  }
  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-2.5 py-2">
      {chips.map((chip) => (
        <span key={chip.key} className="flex items-center gap-1 rounded-full bg-brand-soft py-0.5 ps-2 pe-1 text-[11px] font-semibold text-brand-ink">
          <span className="max-w-[11rem] truncate">{chip.label}</span>
          <button type="button" onClick={() => onChange(chip.next)} aria-label={`${t.filter.remove} ${chip.label}`}
            className="grid size-4 place-items-center rounded-full hover:bg-white/60">
            <CloseIcon className="size-2.5" />
          </button>
        </span>
      ))}
      {chips.length > 1 && (
        <button type="button" onClick={() => onChange({ ...filter, states: [], online: null, offline: null, group: null, q: '' })}
          className="ms-auto text-[11px] font-semibold text-ink-dim hover:text-ink hover:underline">{t.filter.clearAllFilters}</button>
      )}
    </div>
  );
}
