'use client';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Device, Vehicle } from '@/lib/types';
import { Modal } from '../ui/Modal';

const field = 'w-full rounded-lg bg-shell-2 px-2.5 py-2 text-[12.5px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';

interface Props { open: boolean; device: Device | null; vehicles: Vehicle[]; onClose: () => void; onSaved: () => void }

/**
 * Registers a tracker, or edits the one already registered.
 * The IMEI is the device's identity, so it is shown but never changed after creation.
 */
export function DeviceDialog({ open, device, vehicles, onClose, onSaved }: Props) {
  const t = useT();
  const editing = Boolean(device);
  const [imei, setImei] = useState('');
  const [model, setModel] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open) return;
    setImei(device?.imei ?? '');
    setModel(device?.model ?? '');
    setVehicleId(device?.vehicleId ?? '');
    setError(false);
    setBusy(false);
  }, [open, device]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(false);
    try {
      if (device) {
        await api(`/devices/${device.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ model: model.trim() || undefined, vehicleId: vehicleId || null }),
        });
      } else {
        await api('/devices', {
          method: 'POST',
          body: JSON.stringify({ imei: imei.trim(), model: model.trim() || undefined, vehicleId: vehicleId || undefined }),
        });
      }
      onSaved();
      onClose();
    } catch { setError(true); } finally { setBusy(false); }
  }

  return (
    <Modal open={open} title={editing ? t.settings.edit : t.settings.addDevice} closeLabel={t.common.close} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className="block space-y-1">
          <span className="text-[11.5px] font-semibold text-ink-dim">{t.settings.imei}</span>
          {editing
            ? <p className="rounded-lg bg-shell-2 px-2.5 py-2 font-mono text-[12.5px] text-ink-dim" dir="ltr">{device?.imei}</p>
            : <input className={field} dir="ltr" inputMode="text" pattern="[A-Za-z0-9][A-Za-z0-9._:-]{0,63}"
                title="IMEI or device identifier: 1-64 letters, digits, . _ : -"
                required autoFocus value={imei} onChange={(e) => setImei(e.target.value)} placeholder={t.settings.imei} />}
        </label>
        <label className="block space-y-1">
          <span className="text-[11.5px] font-semibold text-ink-dim">{t.settings.model}</span>
          <input className={field} dir="ltr" value={model} onChange={(e) => setModel(e.target.value)} placeholder={t.settings.model} />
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
            className="flex-1 rounded-lg bg-brand py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-60">{t.settings.save}</button>
        </div>
      </form>
    </Modal>
  );
}
