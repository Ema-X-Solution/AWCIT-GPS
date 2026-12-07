'use client';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';
import { Modal } from '../ui/Modal';

const field = 'w-full rounded-lg bg-shell-2 px-2.5 py-2 text-[12.5px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';

interface Props { open: boolean; onClose: () => void; vehicles: Vehicle[]; onSaved: () => void }

/** Bind a tracker to a vehicle from the devices screen, without the inline form. */
export function AddDeviceDialog({ open, onClose, vehicles, onSaved }: Props) {
  const t = useT();
  const [imei, setImei] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => { if (!open) { setImei(''); setVehicleId(''); setError(false); setBusy(false); } }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(false);
    try {
      await api('/devices', { method: 'POST', body: JSON.stringify({ imei: imei.trim(), vehicleId: vehicleId || undefined, model: 'FMB920' }) });
      onSaved(); onClose();
    } catch { setError(true); } finally { setBusy(false); }
  }

  return (
    <Modal open={open} title={t.settings.addDevice} closeLabel={t.common.close} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className="block space-y-1">
          <span className="text-[11.5px] font-semibold text-ink-dim">{t.settings.imei}</span>
          <input className={field} dir="ltr" inputMode="numeric" pattern="\d{15}" required autoFocus
            value={imei} onChange={(e) => setImei(e.target.value)} placeholder={t.settings.imei} />
        </label>
        <label className="block space-y-1">
          <span className="text-[11.5px] font-semibold text-ink-dim">{t.settings.vehicle}</span>
          <select className={field} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
            <option value="">{t.settings.unassigned}</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        {error && <p className="text-[12px] font-semibold text-danger">{t.common.error}</p>}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose}
            className="flex-1 rounded-lg bg-shell-2 py-2 text-[12.5px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-3">{t.common.cancel}</button>
          <button disabled={busy}
            className="flex-1 rounded-lg bg-brand py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-60">{t.settings.add}</button>
        </div>
      </form>
    </Modal>
  );
}
