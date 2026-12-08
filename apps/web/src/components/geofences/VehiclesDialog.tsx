'use client';
import { useState } from 'react';
import { useT } from '@/lib/i18n';
import type { Vehicle } from '@/lib/types';
import { Modal } from '@/components/ui/Modal';

interface Props {
  vehicles: Vehicle[];
  selected: string[];
  onSave: (ids: string[]) => void;
  onClose: () => void;
}

/**
 * Which vehicles a zone watches. None means every vehicle, which is how the platform treats a
 * zone that was never tied to a group of vehicles.
 */
export function VehiclesDialog({ vehicles, selected, onSave, onClose }: Props) {
  const t = useT();
  const [ids, setIds] = useState<string[]>(selected);
  const toggle = (id: string) => setIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Modal open title={t.geofences.vehicles} onClose={onClose} closeLabel={t.common.close}>
      <p className="mb-2 text-[11px] text-ink-dim">{t.geofences.vehiclesHint}</p>
      <div className="max-h-[280px] space-y-1 overflow-y-auto">
        {vehicles.length === 0 && <p className="py-4 text-center text-[12px] text-ink-dim">{t.list.empty}</p>}
        {vehicles.map((v) => (
          <label key={v.id} className="flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-[12px] text-ink hover:bg-shell-2">
            <input type="checkbox" checked={ids.includes(v.id)} onChange={() => toggle(v.id)} className="size-4 accent-[#0AA5CA]" />
            <span className="min-w-0 flex-1 truncate">{v.name}</span>
            {v.plate && <span className="text-[10px] text-ink-dim">{v.plate}</span>}
          </label>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" onClick={() => onSave(ids)}
          className="h-[34px] rounded-[8px] bg-brand px-4 text-[12px] font-bold text-white transition hover:bg-brand-strong">{t.common.save}</button>
        <button type="button" onClick={() => setIds([])}
          className="h-[34px] rounded-[8px] border border-line px-3 text-[12px] text-ink-dim">{t.geofences.allVehicles}</button>
        <button type="button" onClick={onClose}
          className="ms-auto h-[34px] rounded-[8px] border border-brand px-4 text-[12px] font-bold text-brand-ink transition hover:bg-brand-soft">{t.common.cancel}</button>
      </div>
    </Modal>
  );
}
