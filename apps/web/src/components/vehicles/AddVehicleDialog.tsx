'use client';
import { useEffect } from 'react';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';
import { Modal } from '../ui/Modal';
import { FormActions, readError, useZodForm } from '../ui/form';
import { notify } from '../ui/toast';
import { apiErrorMessage } from '@/lib/api-error';

const field = 'w-full rounded-xl bg-shell-2 px-3 py-2.5 text-[13px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';

interface Props { open: boolean; onClose: () => void; onCreated: (vehicle: Vehicle) => void }

/**
 * Add a vehicle without leaving the map: the same fields the settings screen posts,
 * plus the optional IMEI that binds a tracker to the new vehicle.
 *
 * The name is the one rule that reaches the api; the speed limit's 10-250 range and the IMEI's
 * fifteen digits stay on the inputs themselves, where they were, so the browser still refuses them
 * before the form is submitted. The values live in one form store, and a save reports through the
 * app's toast.
 */
export function AddVehicleDialog({ open, onClose, onCreated }: Props) {
  const t = useT();
  const schema = z.object({
    name: z.string().trim().min(1, t.common.nameRequired),
    plate: z.string(),
    speedLimitKmh: z.string(),
    imei: z.string().refine((value) => value.trim() === '' || /^\d{15}$/.test(value.trim()), t.errors.imeiInvalid),
  });
  const form = useZodForm(schema, { defaultValues: { name: '', plate: '', speedLimitKmh: '100', imei: '' } });
  const { register, handleSubmit, reset, formState } = form;

  useEffect(() => {
    if (!open) reset({ name: '', plate: '', speedLimitKmh: '100', imei: '' });
  }, [open, reset]);

  const submit = handleSubmit(async (values) => {
    try {
      const vehicle = await api<Vehicle>('/vehicles', {
        method: 'POST',
        body: JSON.stringify({ name: values.name.trim(), plate: values.plate.trim() || undefined, speedLimitKmh: Number(values.speedLimitKmh) }),
      });
      if (values.imei.trim()) {
        await api('/devices', { method: 'POST', body: JSON.stringify({ imei: values.imei.trim(), vehicleId: vehicle.id, model: 'FMB920' }) });
      }
      notify.success(t.common.saved);
      onCreated(vehicle);
      onClose();
    } catch (e) {
      notify.error(apiErrorMessage(e, t));
    }
  });

  return (
    <Modal open={open} title={t.list.addTitle} closeLabel={t.common.close} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="space-y-3">
        <label className="block space-y-1">
          <span className="text-[12px] font-semibold text-ink-dim">{t.settings.name}</span>
          <input className={field} required autoFocus {...register('name')} placeholder={t.settings.name} />
        </label>
        {readError(formState.errors, 'name') && (
          <p className="text-[12px] font-semibold text-danger">{readError(formState.errors, 'name')}</p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-[12px] font-semibold text-ink-dim">{t.settings.plate}</span>
            <input className={field} {...register('plate')} placeholder={t.settings.plate} />
          </label>
          <label className="block space-y-1">
            <span className="text-[12px] font-semibold text-ink-dim">{t.settings.limit}</span>
            <input className={field} type="number" min={10} max={250} required {...register('speedLimitKmh')} />
          </label>
        </div>
        <label className="block space-y-1">
          <span className="text-[12px] font-semibold text-ink-dim">{t.settings.imei}</span>
          <input className={field} dir="ltr" inputMode="numeric" maxLength={15} {...register('imei')} placeholder={t.settings.imeiOptional} />
          {readError(formState.errors, 'imei') && (
            <p className="text-[12px] font-semibold text-danger">{readError(formState.errors, 'imei')}</p>
          )}
        </label>
        <div className="pt-1">
          <FormActions submitLabel={t.settings.add} cancelLabel={t.common.cancel} onCancel={onClose}
            submitting={formState.isSubmitting} />
        </div>
      </form>
    </Modal>
  );
}
