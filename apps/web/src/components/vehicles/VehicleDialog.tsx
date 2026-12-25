'use client';
import { useVehicleDialog, type Form, type Props } from './useVehicleDialog';
import { FormActions } from '@/components/ui/form';
import { useEffect, useRef, useState } from 'react';

import { Modal } from '../ui/Modal';
import { TabStrip } from '../ui/TabStrip';
import { ObjectArrowIcon } from '../ui/icons';
import { SensorsTab } from './window/SensorsTab';
import { ExpensesTab } from './window/ExpensesTab';

/** The object form's own type: 12px label above a 30px field, as the platform draws it. */
const labelCls = 'block text-[11px] font-medium text-ink';
const field = 'h-[26px] w-full rounded-[4px] bg-white px-2 text-[11.5px] text-ink outline-none ring-1 ring-line placeholder:text-ink-dim focus:ring-brand disabled:opacity-60';
const hint = 'text-[10.5px] text-ink-dim';
const required = <span className="ms-0.5 text-danger">*</span>;

/** dd/mm/yyyy on screen in every browser, ISO in the form: the native picker still opens from the calendar button. */
function DateField({ label, value, onChange }: { label: string; value: string; onChange: (iso: string) => void }) {
  const toText = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');
  const [text, setText] = useState(toText(value));
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => setText(toText(value)), [value]);

  function commit(next: string) {
    setText(next);
    const m = next.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) onChange(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
    else if (!next.trim()) onChange('');
  }

  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-medium text-ink">{label}</span>
      <span className="relative flex items-center">
        <input className={`${field} ps-9`} dir="ltr" inputMode="numeric" placeholder="dd/mm/yyyy"
          value={text} onChange={(e) => commit(e.target.value)} />
        <button type="button" aria-label={label} onClick={() => picker.current?.showPicker?.()}
          className="absolute start-1 grid size-7 place-items-center rounded-md text-ink-dim transition hover:bg-shell-3 hover:text-ink">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
            <path d="M3.5 9.5h17M8 3.5v3M16 3.5v3" />
          </svg>
        </button>
        <input ref={picker} type="date" value={value} tabIndex={-1} aria-hidden
          className="pointer-events-none absolute end-0 bottom-0 size-0 opacity-0"
          onChange={(e) => commit(toText(e.target.value))} />
      </span>
    </label>
  );
}

/**
 * The add/edit vehicle dialog, drawn as the platform AWCIT compares with draws its object form:
 * a 690px panel, a 56px header, seven equal tabs (الصيانة switched off), fields of 30px, and a
 * footer of إلغاء and حفظ. The main tab carries the device activation, so a tracker is registered
 * from here instead of from a second screen.
 */
export function VehicleDialog({ open, onClose, vehicle, device, onSaved }: Props) {
  const {
    t, tab, setTab, form, busy, error, editing, set, onText, fieldError, trigger, tabs, submit,
    manufacturers, models, catalogBusy, pickedModel,
  } = useVehicleDialog({ open, onClose, vehicle, device, onSaved });

  const pair = (children: React.ReactNode) => <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">{children}</div>;
  const text = (key: keyof Form, label: string, extra?: { type?: string; dir?: string; placeholder?: string; star?: boolean; disabled?: boolean }) => {
    const problem = fieldError(key);
    return (
      <label className="block space-y-1">
        <span className="text-[11px] font-medium text-ink">{label}{extra?.star && required}</span>
        <input className={field} type={extra?.type ?? 'text'} dir={extra?.dir} placeholder={extra?.placeholder}
          disabled={extra?.disabled} value={String(form[key])} onChange={onText(key)} />
        {problem && <span data-testid={`field-error-${key}`} className="block text-[11px] font-semibold text-danger">{problem}</span>}
      </label>
    );
  };
  const color = (key: keyof Form, label: string) => (
    <label className="flex h-[30px] items-center justify-between gap-2 rounded-[4px] bg-white px-2 ring-1 ring-line">
      <span className="text-[11px] font-medium text-ink">{label}</span>
      <span className="flex items-center gap-2">
        <span className="font-mono text-[11px] text-ink-dim" dir="ltr">{String(form[key])}</span>
        <input type="color" value={String(form[key])} onChange={onText(key)}
          className="size-5 cursor-pointer rounded border border-line bg-transparent p-0" />
      </span>
    </label>
  );

  return (
    <Modal open={open} frame="form" variant="object" width="max-w-[570px]" closeLabel={t.common.close} onClose={onClose}
      title={editing ? t.dialog.editTitle(vehicle?.name ?? '') : t.dialog.deviceTitle}
      headerIcon={<ObjectArrowIcon className="size-4 text-[#0aa5ca]" />}
      >
      <form onSubmit={submit} className="flex flex-col">
        {/* One row for the whole strip: nine tabs wrapped onto a second row left four of them alone
            there, reading as a second group. Each tab keeps its own width and the strip scrolls
            sideways when the dialog is narrower than the row. */}
        <TabStrip tabs={tabs} active={tab} onChange={setTab} scroll compact />

        <div className="max-h-[calc(100dvh-13rem)] space-y-2 overflow-y-auto px-3.5 py-3">
          {tab === 'main' && (
            <>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-ink">{t.dialog.name}{required}</span>
                <input className={field} value={form.name} onChange={onText('name')} placeholder={t.dialog.namePlaceholder} />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-ink">{t.dialog.imei}{required}</span>
                {/* Digits only, fifteen of them, and the box stops at fifteen: the api refuses any
                    other numeric identifier, so the field cannot produce one. */}
                <input className={field} value={form.imei} dir="ltr" inputMode="numeric" maxLength={15}
                  data-testid="vehicle-imei"
                  onChange={(e) => {
                    set('imei')(e.target.value.replace(/[^0-9]/g, ''));
                    // Once the field has been read and refused, keep reading it as it is corrected,
                    // so the message clears the moment the fifteenth digit arrives.
                    if (fieldError('imei')) void trigger('imei');
                  }}
                  onBlur={() => { if (form.imei.trim()) void trigger('imei'); }}
                  disabled={editing && !!device} placeholder={t.dialog.imeiPlaceholder} />
                {fieldError('imei') && (
                  <span data-testid="vehicle-imei-error" className="block text-[11.5px] font-semibold text-danger">{fieldError('imei')}</span>
                )}
              </label>

              <label className="flex items-center gap-2 pt-0.5">
                <input type="checkbox" className="size-3.5 accent-brand" checked={form.activate}
                  onChange={(e) => set('activate')(e.target.checked)} />
                <span className="text-[11px] font-medium text-ink">{t.dialog.activate}</span>
              </label>

              {form.activate && (
                <div className="space-y-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-ink">{t.dialog.manufacturer}</span>
                    <select className={field} value={form.manufacturer}
                      onChange={(e) => { set('manufacturer')(e.target.value); set('modelId')(''); }}>
                      <option value="">{t.dialog.chooseManufacturer}</option>
                      {manufacturers.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
                    </select>
                    <span className={hint}>{t.dialog.manufacturerHint}</span>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-ink">{t.dialog.deviceModel}</span>
                    <select className={field} value={form.modelId} disabled={!form.manufacturer || catalogBusy}
                      onChange={(e) => set('modelId')(e.target.value)}>
                      <option value="">{t.dialog.chooseModel}</option>
                      {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-ink">{t.dialog.apnConfig}</span>
                    <select className={field} disabled value="">
                      <option value="">{t.dialog.apnConfigMissing}</option>
                    </select>
                  </label>
                  {text('apn', t.dialog.apn, { dir: 'ltr' })}
                  {pair(<>
                    {text('apnUsername', t.dialog.apnUsername, { dir: 'ltr' })}
                    {text('apnPassword', t.dialog.apnPassword, { type: 'password', dir: 'ltr' })}
                  </>)}
                </div>
              )}
            </>
          )}

          {tab === 'sensors' && vehicle && <SensorsTab vehicleId={vehicle.id} />}

          {tab === 'expenses' && vehicle && <ExpensesTab vehicleId={vehicle.id} />}

          {tab === 'cameras' && (
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-ink">{t.dialog.cameraModel}</span>
              <select className={field} disabled value=""><option value="">{t.dialog.noSource}</option></select>
              <span className={hint}>{t.dialog.camerasHint}</span>
            </label>
          )}

          {tab === 'icons' && (
            <>
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-ink">{t.dialog.iconType}</span>
                <select className={field} value={form.iconType} onChange={onText('iconType')}>
                  <option value="arrow">{t.dialog.iconArrow}</option>
                  <option value="side">{t.dialog.iconSide}</option>
                </select>
              </label>
              <div className="space-y-2">
                {color('iconColorMoving', t.dialog.colorMoving)}
                {color('iconColorStopped', t.dialog.colorStopped)}
                {color('iconColorOffline', t.dialog.colorOffline)}
                {color('iconColorEngine', t.dialog.colorEngine)}
                {color('iconColorBlocked', t.dialog.colorBlocked)}
              </div>
            </>
          )}

          {tab === 'advanced' && (
            <>
              {pair(<>
                {text('groupName', t.dialog.group)}
                {text('phone', t.dialog.phone, { dir: 'ltr' })}
              </>)}
              {pair(<>
                <DateField label={t.dialog.simActivatedAt} value={String(form.simActivatedAt)} onChange={set('simActivatedAt')} />
                <DateField label={t.dialog.simExpiresAt} value={String(form.simExpiresAt)} onChange={set('simExpiresAt')} />
              </>)}
              {pair(<>
                {text('vin', t.dialog.vin, { dir: 'ltr' })}
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-ink">{t.dialog.deviceModel}</span>
                  <input className={field} disabled value={pickedModel?.displayName ?? device?.model ?? ''} placeholder="—" />
                </label>
              </>)}
              {pair(<>
                <DateField label={t.dialog.installDate} value={String(form.installDate)} onChange={set('installDate')} />
                {text('plate', t.dialog.plate)}
              </>)}
              {pair(<>
                {text('registrationNo', t.dialog.registrationNo)}
                {text('ownerName', t.dialog.owner)}
              </>)}
              {text('notes', t.dialog.notes)}
              {text('comment', t.dialog.comment)}
            </>
          )}

          {tab === 'accuracy' && (
            <>
              <label className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-ink">{t.dialog.gpsCheck}</span>
                <input type="checkbox" className="size-4 accent-brand" checked={form.gpsCheck}
                  onChange={(e) => set('gpsCheck')(e.target.checked)} />
              </label>
              {pair(<>
                {text('speedLimitKmh', t.dialog.speedLimit, { type: 'number' })}
                {text('minMoveSpeedKmh', t.dialog.minMoveSpeed, { type: 'number' })}
              </>)}
              {pair(<>
                {text('fuelIncreaseThreshold', t.dialog.fuelIncrease, { type: 'number' })}
                {text('fuelTheftThreshold', t.dialog.fuelTheft, { type: 'number' })}
              </>)}
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-ink">{t.dialog.fuelChangeAfterStop}</span>
                <select className={field} disabled value=""><option value="">{t.dialog.noSource}</option></select>
              </label>
            </>
          )}

          {tab === 'trail' && (
            <>
              {color('trailColor', t.dialog.trailColor)}
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-ink">{t.dialog.tailLength}</span>
                <select className={field} disabled value=""><option value="">{t.dialog.tailLengthMissing}</option></select>
              </label>
              {text('trailDistanceKm', t.dialog.trailDistance, { type: 'number' })}
            </>
          )}

          {error && <p className="text-[12px] font-semibold text-danger">{error}</p>}
        </div>

        <div className="flex items-center px-4 pb-4 pt-3">
          <FormActions submitLabel={t.dialog.save} cancelLabel={t.common.cancel} onCancel={onClose} submitting={busy} />
        </div>
      </form>
    </Modal>
  );
}

