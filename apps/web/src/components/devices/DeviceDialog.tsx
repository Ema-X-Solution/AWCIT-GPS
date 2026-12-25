'use client';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { apiErrorMessage } from '@/lib/api-error';
import { CatalogItem, CatalogPage, Device, ProtocolOption, Vehicle } from '@/lib/types';
import { deviceCatalog } from '@/lib/device-catalog';
import { FormActions } from '../ui/form';
import { notify } from '../ui/toast';
import { Modal } from '../ui/Modal';

/** The object form's own type, the same one the vehicle form uses: 11px label above a 26px field. */
const field = 'h-[26px] w-full rounded-[4px] bg-white px-2 text-[11.5px] text-ink outline-none ring-1 ring-line placeholder:text-ink-dim focus:ring-brand disabled:opacity-60';

interface Props { open: boolean; device: Device | null; vehicles: Vehicle[]; protocols: ProtocolOption[]; onClose: () => void; onSaved: () => void }

/**
 * Registers a tracker on a vehicle, or edits the one already registered.
 *
 * There is no IMEI field: the vehicle carries its own identifier, and the api reads it from the
 * vehicle record when it registers the device. So a vehicle is chosen first, then the protocol it
 * speaks and the model from the device catalog, and the identifier is never typed twice.
 */
export function DeviceDialog({ open, device, vehicles, protocols, onClose, onSaved }: Props) {
  const t = useT();
  const editing = Boolean(device);
  const [devices, setDevices] = useState<Device[]>([]);
  const [models, setModels] = useState<CatalogItem[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [protocol, setProtocol] = useState('');
  const [modelId, setModelId] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  // Every vehicle that already carries a device is not a candidate: one device per vehicle.
  useEffect(() => {
    if (!open) return;
    setFailed('');
    setVehicleId(device?.vehicleId ?? '');
    setProtocol(device?.protocol ?? '');
    setModelId('');
    let alive = true;
    api<{ rows: Device[] }>('/devices?limit=200&offset=0')
      .then((r) => { if (alive) setDevices(r.rows ?? []); })
      .catch(() => { if (alive) setDevices([]); });
    return () => { alive = false; };
  }, [open, device?.id, device?.vehicleId, device?.protocol]);

  // The models of the chosen protocol, from the catalog: a model whose protocol is switched off is
  // never offered, because a device of it could not report.
  useEffect(() => {
    if (!open || !protocol) { setModels([]); return; }
    let alive = true;
    deviceCatalog<CatalogPage>(`/device-catalog?limit=100&onlyAvailable=1&protocol=${encodeURIComponent(protocol)}`)
      .then((page) => { if (alive) setModels(page.items ?? []); })
      .catch(() => { if (alive) setModels([]); });
    return () => { alive = false; };
  }, [open, protocol]);

  const vehicleOptions = useMemo(() => {
    const taken = new Set(devices.map((d) => d.vehicleId).filter((id): id is string => Boolean(id)));
    return vehicles.filter((v) => (editing && v.id === device?.vehicleId) || !taken.has(v.id));
  }, [vehicles, devices, editing, device?.vehicleId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFailed('');
    if (!vehicleId) { setFailed(t.activationPanel.vehicleRequiredMessage); return; }
    if (!editing && !modelId) { setFailed(t.activationPanel.modelRequiredMessage); return; }
    setBusy(true);
    try {
      if (device) {
        await api(`/devices/${device.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ model: models.find((m) => m.id === modelId)?.displayName ?? undefined, vehicleId: vehicleId || null }),
        });
      } else {
        // One request: the api registers the device, links the vehicle and reads the identifier the
        // vehicle already carries. The dialog sends no IMEI of its own.
        await api('/devices/activate', { method: 'POST', body: JSON.stringify({ vehicleId, modelId }) });
      }
      notify.success(t.common.saved);
      onSaved();
      onClose();
    } catch (error) {
      setFailed(apiErrorMessage(error, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} frame="form" variant="object" width="max-w-[570px]" title={editing ? t.settings.edit : t.settings.addDevice} closeLabel={t.common.close} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-2 px-3.5 py-3">
        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-ink">{t.activationPanel.vehicle}</span>
          <select className={field} data-testid="device-vehicle" value={vehicleId} disabled={!vehicleOptions.length}
            onChange={(e) => { setVehicleId(e.target.value); setFailed(''); }}>
            <option value="">{vehicleOptions.length ? t.activationPanel.chooseVehicle : t.activationPanel.noVehicles}</option>
            {vehicleOptions.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-ink">{t.settings.protocol}</span>
          {editing
            ? <p className={`${field} flex items-center font-mono text-ink-dim`} dir="ltr">{device?.protocol ?? '-'}</p>
            : <select className={field} data-testid="device-protocol" value={protocol} onChange={(e) => { setProtocol(e.target.value); setModelId(''); }}>
                <option value="">{t.settings.protocolPick}</option>
                {protocols.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>}
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-ink">{t.settings.model}</span>
          <select className={field} data-testid="device-model" value={modelId} disabled={!protocol}
            onChange={(e) => setModelId(e.target.value)}>
            <option value="">{t.dialog.chooseModel}</option>
            {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
          </select>
        </label>

        {failed && <p data-testid="device-error" className="text-[11px] font-semibold text-danger">{failed}</p>}

        <div className="pt-1">
          <FormActions submitLabel={t.settings.save} cancelLabel={t.common.cancel} onCancel={onClose}
            submitting={busy || !vehicleOptions.length} submitTestId="device-save" />
        </div>
      </form>
    </Modal>
  );
}
