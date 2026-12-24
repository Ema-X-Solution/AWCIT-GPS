'use client';
import { useEffect } from 'react';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Device, ProtocolOption, Vehicle } from '@/lib/types';
import { FormActions, useZodForm } from '../ui/form';
import { notify } from '../ui/toast';
import { Modal } from '../ui/Modal';

const field = 'w-full rounded-lg bg-shell-2 px-2.5 py-2 text-[12.5px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';

/**
 * The device's own fields. A new device needs its identifier and its protocol - the identifier is the
 * device's identity and the protocol decides how it talks - while a registered one only lets the model
 * and the vehicle be changed, so those two are optional here and shown read-only in the dialog.
 */
const deviceSchema = z.object({
  imei: z.string().trim().min(1).max(64),
  protocol: z.string().trim().min(1),
  model: z.string(),
  vehicleId: z.string(),
});

type DeviceValues = z.infer<typeof deviceSchema>;

interface Props { open: boolean; device: Device | null; vehicles: Vehicle[]; protocols: ProtocolOption[]; onClose: () => void; onSaved: () => void }

/**
 * Registers a tracker, or edits the one already registered.
 * The IMEI is the device's identity, so it is shown but never changed after creation. The protocol
 * is chosen here because the device's route follows from it; the route itself is the server's to
 * decide, so it is never sent.
 */
export function DeviceDialog({ open, device, vehicles, protocols, onClose, onSaved }: Props) {
  const t = useT();
  const editing = Boolean(device);
  const form = useZodForm(deviceSchema, { defaultValues: { imei: '', protocol: '', model: '', vehicleId: '' } });
  const { register, reset, handleSubmit, formState } = form;

  useEffect(() => {
    if (!open) return;
    reset({
      imei: device?.imei ?? '',
      protocol: device?.protocol ?? '',
      model: device?.model ?? '',
      vehicleId: device?.vehicleId ?? '',
    });
  }, [open, device, reset]);

  const submit = handleSubmit(async (values: DeviceValues) => {
    try {
      if (device) {
        await api(`/devices/${device.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ model: values.model.trim() || undefined, vehicleId: values.vehicleId || null }),
        });
      } else {
        await api('/devices', {
          method: 'POST',
          body: JSON.stringify({
            imei: values.imei.trim(), protocol: values.protocol,
            model: values.model.trim() || undefined, vehicleId: values.vehicleId || undefined,
          }),
        });
      }
      notify.success(t.settings.save);
      onSaved();
      onClose();
    } catch (error) {
      notify.error(error instanceof Error && error.message ? error.message : t.common.error);
    }
  });

  return (
    <Modal open={open} title={editing ? t.settings.edit : t.settings.addDevice} closeLabel={t.common.close} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-3">
        <label className="block space-y-1">
          <span className="text-[11.5px] font-semibold text-ink-dim">{t.settings.imei}</span>
          {editing
            ? <p className="rounded-lg bg-shell-2 px-2.5 py-2 font-mono text-[12.5px] text-ink-dim" dir="ltr">{device?.imei}</p>
            : <input className={field} dir="ltr" data-testid="device-imei" inputMode="text" pattern="[A-Za-z0-9][A-Za-z0-9._:\-]{0,63}"
                title="IMEI or device identifier: 1-64 letters, digits, . _ : -"
                autoFocus placeholder={t.settings.imei} {...register('imei')} />}
        </label>
        <label className="block space-y-1">
          <span className="text-[11.5px] font-semibold text-ink-dim">{t.settings.protocol}</span>
          {editing
            ? <p className="rounded-lg bg-shell-2 px-2.5 py-2 font-mono text-[12.5px] text-ink-dim" dir="ltr">{device?.protocol ?? '-'}</p>
            : <select className={field} data-testid="device-protocol" {...register('protocol')}>
                <option value="" disabled>{t.settings.protocolPick}</option>
                {protocols.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>}
        </label>
        <label className="block space-y-1">
          <span className="text-[11.5px] font-semibold text-ink-dim">{t.settings.model}</span>
          <input className={field} dir="ltr" data-testid="device-model" placeholder={t.settings.model} {...register('model')} />
        </label>
        <label className="block space-y-1">
          <span className="text-[11.5px] font-semibold text-ink-dim">{t.settings.vehicle}</span>
          <select className={field} data-testid="device-vehicle" {...register('vehicleId')}>
            <option value="">{t.settings.unassigned}</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        {formState.errors.imei && <p data-testid="device-error" className="text-[12px] font-semibold text-danger">{t.settings.imei}</p>}
        {formState.errors.protocol && <p data-testid="device-error" className="text-[12px] font-semibold text-danger">{t.settings.protocol}</p>}
        <div className="pt-1">
          <FormActions submitLabel={t.settings.save} cancelLabel={t.common.cancel} onCancel={onClose}
            submitting={formState.isSubmitting} submitTestId="device-save" />
        </div>
      </form>
    </Modal>
  );
}
