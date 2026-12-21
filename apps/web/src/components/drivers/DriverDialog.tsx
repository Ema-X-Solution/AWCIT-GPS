'use client';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import type { Driver } from '@/lib/types';
import { CloseIcon, DriversIcon } from '@/components/ui/icons';
import { validateDriverForm, type DriverFormErrors } from '@/lib/drivers';
import { VehiclePicker, type PickableVehicle } from './VehiclePicker';

interface Props {
  open: boolean;
  /** The driver being edited, or null when a new one is being added. */
  driver: Driver | null;
  vehicles: PickableVehicle[];
  onClose: () => void;
  onSaved: () => void;
}

const field = 'h-[30px] w-full rounded-[10px] border bg-shell px-3 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand';
const label = 'mb-1 block text-[12px] font-medium text-ink';

/**
 * «سائق»: the platform's driver form, field for field and in its order.
 *
 * الاسم (the only required field) → الاجهزة → تعيين كا حالي → بطاقة السائق RFID → البريد الإلكترونى
 * and هاتف side by side → الوصف. The two errors are the platform's own sentences, shown under the
 * field that failed and before anything is sent.
 *
 * «تعيين كا حالي» is drawn and left disabled, exactly as the platform draws it: its control is
 * disabled there too, so the column it would fill stays empty.
 */
export function DriverDialog({ open, driver, vehicles, onClose, onSaved }: Props) {
  const t = useT();
  const [name, setName] = useState('');
  const [rfid, setRfid] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [description, setDescription] = useState('');
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<DriverFormErrors>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(driver?.name ?? '');
    setRfid(driver?.rfid ?? '');
    setPhone(driver?.phone ?? '');
    setEmail(driver?.email ?? '');
    setDescription(driver?.description ?? '');
    setVehicleIds(driver?.vehicles.map((v) => v.id) ?? []);
    setErrors({});
    setFailed(false);
    setBusy(false);
  }, [open, driver]);

  if (!open) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found = validateDriverForm({ name, email });
    setErrors(found);
    if (found.name || found.email) return;
    setBusy(true);
    setFailed(false);
    const body = JSON.stringify({ name: name.trim(), rfid, phone, email, description, vehicleIds });
    try {
      if (driver) await api(`/drivers/${driver.id}`, { method: 'PATCH', body });
      else await api('/drivers', { method: 'POST', body });
      onSaved();
      onClose();
    } catch { setFailed(true); } finally { setBusy(false); }
  }

  return (
    <div className="fixed inset-0 z-[2000] grid place-items-start bg-navy-950/55 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={driver ? t.drivers.editTitle : t.drivers.addTitle}
        onMouseDown={(e) => e.stopPropagation()}
        className="mx-auto mt-[28px] w-[690px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-[16px] bg-shell shadow-[0_5px_12px_rgba(0,0,0,0.3)]">
        <div className="flex h-14 items-center gap-2 border-b border-line px-5">
          <DriversIcon className="size-4 text-brand" />
          <h2 className="text-[16px] font-semibold text-ink">{t.drivers.addTitle}</h2>
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="ms-auto grid size-8 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-[18px]" />
          </button>
        </div>

        <form onSubmit={submit} className="px-5 py-4">
          <div className="space-y-3">
            <div>
              <label className={label} htmlFor="driver-name">{t.drivers.name}</label>
              <input id="driver-name" value={name} onChange={(e) => { setName(e.target.value); setErrors((x) => ({ ...x, name: undefined })); }}
                placeholder={t.drivers.namePlaceholder} data-testid="driver-name"
                className={`${field} ${errors.name ? 'border-red-500' : 'border-line'}`} />
              {errors.name && <p data-testid="driver-name-error" className="mt-1 text-[12px] text-red-600">{errors.name}</p>}
            </div>

            <div>
              <span className={label}>{t.drivers.vehicles}</span>
              <VehiclePicker vehicles={vehicles} selected={vehicleIds} onChange={setVehicleIds}
                placeholder={t.drivers.vehiclesPlaceholder} ariaLabel={t.drivers.vehicles}
                labels={{
                  search: t.drivers.search, selectAll: t.drivers.selectAll, close: t.drivers.close,
                  notInGroup: t.drivers.notInGroup, empty: t.drivers.empty,
                }} />
            </div>

            <div>
              <span className={label}>{t.drivers.currentDevice}</span>
              {/* Drawn and disabled, as the platform draws it: its own control never enables either. */}
              <div aria-disabled className="flex h-[30px] w-full items-center gap-2 rounded-[10px] border border-line bg-shell-2 px-3 text-[12px] text-ink-dim">
                {/* The platform's own square: a white box with the line colour round it, at the field's start. */}
                <input type="checkbox" disabled aria-label={t.drivers.currentDevice} data-testid="driver-current-device"
                  className="size-[14px] shrink-0 appearance-none rounded-[4px] border border-line bg-shell" />
                <span className="min-w-0 flex-1 truncate">{t.drivers.currentDevicePlaceholder}</span>
                <svg viewBox="0 0 12 12" aria-hidden className="size-3 shrink-0"><path d="M2 4.5 6 8.5l4-4" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
              </div>
            </div>

            <div>
              <label className={label} htmlFor="driver-rfid">{t.drivers.rfid}</label>
              <input id="driver-rfid" value={rfid} onChange={(e) => setRfid(e.target.value)}
                placeholder={t.drivers.rfidPlaceholder} className={`${field} border-line`} />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={label} htmlFor="driver-email">{t.drivers.email}</label>
                <input id="driver-email" dir="ltr" value={email} onChange={(e) => { setEmail(e.target.value); setErrors((x) => ({ ...x, email: undefined })); }}
                  placeholder={t.drivers.emailPlaceholder} data-testid="driver-email"
                  className={`${field} ${errors.email ? 'border-red-500' : 'border-line'}`} />
                {errors.email && <p data-testid="driver-email-error" className="mt-1 text-[12px] text-red-600">{errors.email}</p>}
              </div>
              <div>
                <label className={label} htmlFor="driver-phone">{t.drivers.phone}</label>
                <input id="driver-phone" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)}
                  placeholder={t.drivers.phonePlaceholder} className={`${field} border-line`} />
              </div>
            </div>

            <div>
              <label className={label} htmlFor="driver-description">{t.drivers.description}</label>
              <textarea id="driver-description" value={description} onChange={(e) => setDescription(e.target.value)}
                placeholder={t.drivers.descriptionPlaceholder} rows={2}
                className="h-[48px] w-full resize-none rounded-[10px] border border-line bg-shell px-3 py-1.5 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand" />
            </div>
          </div>

          {failed && <p className="mt-3 text-[12px] font-semibold text-red-600">{t.common.error}</p>}

          <div className="mt-4 flex items-center gap-2">
            <button type="button" onClick={onClose}
              className="h-[34px] rounded-[8px] border border-brand bg-shell px-4 text-[13px] font-semibold text-brand hover:bg-brand/10">
              {t.drivers.cancel}
            </button>
            <button type="submit" disabled={busy} data-testid="driver-save"
              className="h-[34px] rounded-[8px] bg-brand px-4 text-[13px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-40">
              {t.drivers.save}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
