'use client';
import { useVehicleDialog, type Form, type Props } from './useVehicleDialog';
import { useEffect, useRef, useState } from 'react';

import { Modal } from '../ui/Modal';
import { ObjectArrowIcon } from '../ui/icons';

/** The object form's own type: 12px label above a 30px field, as the platform draws it. */
const labelCls = 'block text-[12px] font-medium text-ink';
const field = 'h-[30px] w-full rounded-[10px] bg-shell-2 px-3 text-[12px] font-medium text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:ring-brand disabled:opacity-60';
const hint = 'text-[11.5px] text-ink-dim';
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
      <span className="text-[12px] font-medium text-ink">{label}</span>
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
    t, tab, setTab, form, busy, error, editing, set, onText, tabs, submit,
    manufacturers, models, catalogBusy, pickedModel,
  } = useVehicleDialog({ open, onClose, vehicle, device, onSaved });

  const pair = (children: React.ReactNode) => <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">{children}</div>;
  const text = (key: keyof Form, label: string, extra?: { type?: string; dir?: string; placeholder?: string; star?: boolean; disabled?: boolean }) => (
    <label className="block space-y-1">
      <span className="text-[12px] font-medium text-ink">{label}{extra?.star && required}</span>
      <input className={field} type={extra?.type ?? 'text'} dir={extra?.dir} placeholder={extra?.placeholder}
        disabled={extra?.disabled} value={String(form[key])} onChange={onText(key)} />
    </label>
  );
  const color = (key: keyof Form, label: string) => (
    <label className="flex h-[30px] items-center justify-between gap-2 rounded-[10px] bg-shell-2 px-3">
      <span className="text-[12px] font-medium text-ink">{label}</span>
      <span className="flex items-center gap-2">
        <span className="font-mono text-[11px] text-ink-dim" dir="ltr">{String(form[key])}</span>
        <input type="color" value={String(form[key])} onChange={onText(key)}
          className="size-5 cursor-pointer rounded border border-line bg-transparent p-0" />
      </span>
    </label>
  );

  return (
    <Modal open={open} frame="form" width="max-w-[690px]" closeLabel={t.common.close} onClose={onClose}
      title={editing ? t.dialog.editTitle(vehicle?.name ?? '') : t.dialog.deviceTitle}
      headerIcon={<ObjectArrowIcon className="size-4 text-[#0aa5ca]" />}
      >
      <form onSubmit={submit} className="flex flex-col">
        {/* The tabs on one row at every width. They share the width equally instead of a fixed 115px
            each, which added up to more than the modal and pushed the last one past its edge, and the
            row never scrolls sideways: no tab is ever outside the strip. */}
        <div className="flex flex-nowrap border-b border-line bg-shell-2" role="tablist">
          {tabs.map((x) => (
            <button key={x.key} type="button" role="tab" disabled={x.disabled}
              aria-selected={tab === x.key} onClick={() => !x.disabled && setTab(x.key)}
              className={`relative h-12 min-w-0 flex-1 basis-0 truncate border-s border-line px-1 pb-0.5 text-[11px] transition first:border-s-0 sm:px-2 sm:text-[13px] ${
                tab === x.key
                  ? 'bg-shell text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[5px] after:bg-brand'
                  : x.disabled
                    ? 'cursor-not-allowed bg-shell-3/40 text-ink-dim/60'
                    : 'text-ink hover:bg-shell/70'}`}>
              {x.label}
            </button>
          ))}
        </div>
        {/* «كاميرات» takes a row of its own inside the same strip, under «رئيسي», as the platform's
            form has it: a seventh tab in the one row would either squeeze every tab or scroll. */}
        <div className="flex border-b border-line bg-shell-2" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'cameras'} onClick={() => setTab('cameras')}
            className={`relative h-11 min-w-0 flex-1 basis-0 truncate px-1 pb-0.5 text-[11px] transition sm:px-2 sm:text-[13px] ${
              tab === 'cameras'
                ? 'bg-shell text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[5px] after:bg-brand'
                : 'text-ink hover:bg-shell/70'}`}>
            {t.dialog.tabs.cameras}
          </button>
          {/* The five empty slots keep the tab exactly one tab wide, so it lines up under «رئيسي». */}
          {[0, 1, 2, 3, 4].map((i) => <span key={i} aria-hidden className="min-w-0 flex-1 basis-0" />)}
        </div>

        <div className="max-h-[calc(100dvh-15rem)] space-y-2.5 overflow-y-auto px-4 py-3 sm:min-h-[19rem] sm:space-y-3 sm:px-5 sm:py-4">
          {tab === 'main' && (
            <>
              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-ink">{t.dialog.name}{required}</span>
                <input className={field} value={form.name} onChange={onText('name')} placeholder={t.dialog.namePlaceholder} />
              </label>
              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-ink">{t.dialog.imei}{required}</span>
                <input className={field} value={form.imei} onChange={onText('imei')}
                  disabled={editing && !!device} placeholder={t.dialog.imeiPlaceholder} />
              </label>

              <label className="flex items-center gap-2 pt-1">
                <input type="checkbox" className="size-4 accent-brand" checked={form.activate}
                  onChange={(e) => set('activate')(e.target.checked)} />
                <span className="text-[12px] font-medium text-ink">{t.dialog.activate}</span>
              </label>

              {form.activate && (
                <div className="space-y-3">
                  <label className="block space-y-1">
                    <span className="text-[12px] font-medium text-ink">{t.dialog.manufacturer}</span>
                    <select className={field} value={form.manufacturer}
                      onChange={(e) => { set('manufacturer')(e.target.value); set('modelId')(''); }}>
                      <option value="">{t.dialog.chooseManufacturer}</option>
                      {manufacturers.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
                    </select>
                    <span className={hint}>{t.dialog.manufacturerHint}</span>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[12px] font-medium text-ink">{t.dialog.deviceModel}</span>
                    <select className={field} value={form.modelId} disabled={!form.manufacturer || catalogBusy}
                      onChange={(e) => set('modelId')(e.target.value)}>
                      <option value="">{catalogBusy ? t.dialog.loadingModels : t.dialog.chooseModel}</option>
                      {models.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[12px] font-medium text-ink">{t.dialog.apnConfig}</span>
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

          {tab === 'cameras' && (
            <label className="block space-y-1">
              <span className="text-[12px] font-medium text-ink">{t.dialog.cameraModel}</span>
              <select className={field} disabled value=""><option value="">{t.dialog.noSource}</option></select>
              <span className={hint}>{t.dialog.camerasHint}</span>
            </label>
          )}

          {tab === 'icons' && (
            <>
              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-ink">{t.dialog.iconType}</span>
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
                  <span className="text-[12px] font-medium text-ink">{t.dialog.deviceModel}</span>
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
                <span className="text-[12px] font-medium text-ink">{t.dialog.gpsCheck}</span>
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
                <span className="text-[12px] font-medium text-ink">{t.dialog.fuelChangeAfterStop}</span>
                <select className={field} disabled value=""><option value="">{t.dialog.noSource}</option></select>
              </label>
            </>
          )}

          {tab === 'trail' && (
            <>
              {color('trailColor', t.dialog.trailColor)}
              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-ink">{t.dialog.tailLength}</span>
                <select className={field} disabled value=""><option value="">{t.dialog.tailLengthMissing}</option></select>
              </label>
              {text('trailDistanceKm', t.dialog.trailDistance, { type: 'number' })}
            </>
          )}

          {error && <p className="text-[12px] font-semibold text-danger">{error}</p>}
        </div>

        <div className="flex items-center gap-2 px-4 pb-4 pt-3">
          <button type="button" onClick={onClose}
            className="h-[34px] rounded-lg border border-brand bg-shell px-[18px] text-[14px] font-medium text-brand transition hover:bg-brand-soft">
            {t.common.cancel}
          </button>
          <button disabled={busy}
            className="h-[34px] rounded-lg bg-brand px-[18px] text-[14px] font-medium text-white transition hover:bg-brand-strong disabled:opacity-60">
            {t.dialog.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}

