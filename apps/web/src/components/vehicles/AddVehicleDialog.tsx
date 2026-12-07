'use client';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';
import { Modal } from '../ui/Modal';

const field = 'w-full rounded-xl bg-shell-2 px-3 py-2.5 text-[13px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';

interface Props { open: boolean; onClose: () => void; onCreated: (vehicle: Vehicle) => void }

/**
 * Add a vehicle without leaving the map: the same fields the settings screen posts,
 * plus the optional IMEI that binds a tracker to the new vehicle.
 */
export function AddVehicleDialog({ open, onClose, onCreated }: Props) {
  const t = useT();
  const [name, setName] = useState('');
  const [plate, setPlate] = useState('');
  const [limit, setLimit] = useState('100');
  const [imei, setImei] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => { if (!open) { setName(''); setPlate(''); setLimit('100'); setImei(''); setError(false); setBusy(false); } }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(false);
    try {
      const vehicle = await api<Vehicle>('/vehicles', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), plate: plate.trim() || undefined, speedLimitKmh: Number(limit) }),
      });
      if (imei.trim()) {
        await api('/devices', { method: 'POST', body: JSON.stringify({ imei: imei.trim(), vehicleId: vehicle.id, model: 'FMB920' }) });
      }
      onCreated(vehicle);
      onClose();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title={t.list.addTitle} closeLabel={t.common.close} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className="block space-y-1">
          <span className="text-[12px] font-semibold text-ink-dim">{t.settings.name}</span>
          <input className={field} required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t.settings.name} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-[12px] font-semibold text-ink-dim">{t.settings.plate}</span>
            <input className={field} value={plate} onChange={(e) => setPlate(e.target.value)} placeholder={t.settings.plate} />
          </label>
          <label className="block space-y-1">
            <span className="text-[12px] font-semibold text-ink-dim">{t.settings.limit}</span>
            <input className={field} type="number" min={10} max={250} required value={limit} onChange={(e) => setLimit(e.target.value)} />
          </label>
        </div>
        <label className="block space-y-1">
          <span className="text-[12px] font-semibold text-ink-dim">{t.settings.imei}</span>
          <input className={field} dir="ltr" inputMode="numeric" pattern="\d{15}" value={imei} onChange={(e) => setImei(e.target.value)} placeholder={t.settings.imeiOptional} />
        </label>
        {error && <p className="text-[12px] font-semibold text-danger">{t.common.error}</p>}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose}
            className="flex-1 rounded-xl bg-shell-2 py-2.5 text-[13px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-3">{t.common.cancel}</button>
          <button disabled={busy}
            className="flex-1 rounded-xl bg-brand py-2.5 text-[13px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-60">{t.settings.add}</button>
        </div>
      </form>
    </Modal>
  );
}
