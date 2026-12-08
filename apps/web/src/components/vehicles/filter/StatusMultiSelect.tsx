'use client';
import { useT } from '@/lib/i18n';
import type { VehicleStateKey } from '@/lib/types';
import { MultiSelect } from '../../ui/MultiSelect';
import { STATE_KEYS } from './vehicleFilter';

/**
 * The ten filter options in the platform's own order: five rows of two, so the right column
 * reads moving / engine on / online / parked / expired and the left one the opposite of each.
 */
export function StatusMultiSelect({ value, onChange }: { value: VehicleStateKey[]; onChange: (next: VehicleStateKey[]) => void }) {
  const t = useT();
  return (
    <MultiSelect
      columns={2}
      options={STATE_KEYS.map((key) => ({ key, label: t.filter.states[key] }))}
      value={value}
      onChange={(next) => onChange(next as VehicleStateKey[])}
      label={t.filter.chooseState}
      boxClassName="mt-2 grid h-[225px] content-start gap-x-6 overflow-y-auto rounded-xl border border-line px-3 py-2"
      searchLabel={t.filter.searchStates}
      selectAllLabel={t.filter.selectAll}
      clearAllLabel={t.filter.clearAll}
      emptyLabel={t.filter.noMatch}
    />
  );
}
