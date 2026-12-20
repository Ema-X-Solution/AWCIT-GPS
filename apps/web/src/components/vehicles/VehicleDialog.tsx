'use client';
import { useVehicleDialog, type Props, type Form } from './useVehicleDialog';
import { useEffect, useRef, useState } from 'react';

import { Modal } from '../ui/Modal';

const field = 'w-full rounded-lg bg-shell-2 px-2.5 py-2 text-[12.5px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';
const labelCls = 'text-[11.5px] font-semibold text-ink-dim';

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
      <span className={labelCls}>{label}</span>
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
 * The add/edit vehicle dialog, in the tabs the platform AWCIT compares with uses.
 * The five live tabs read and write real columns; the rest say so instead of pretending.
 */
export function VehicleDialog({ open, onClose, vehicle, device, onSaved }: Props) {
  const {
    t, tab, setTab, form, busy, error,
    editing, tabRow, edges, setEdges, set, onText,
    tabs, submit,
  } = useVehicleDialog({ open, onClose, vehicle, device, onSaved });

  const row = (children: React.ReactNode) => <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">{children}</div>;
  const text = (key: keyof Form, label: string, extra?: { type?: string; dir?: string; placeholder?: string }) => (
    <label className="block space-y-1">
      <span className={labelCls}>{label}</span>
      {/* A native date input follows the element's lang, so it reads dd/mm/yyyy here instead of mm/dd/yyyy. */}
      <input className={field} type={extra?.type ?? 'text'} dir={extra?.dir} placeholder={extra?.placeholder}
        value={String(form[key])} onChange={onText(key)} />
    </label>
  );
  const color = (key: keyof Form, label: string) => (
    <label className="flex items-center justify-between gap-2 rounded-lg bg-shell-2 px-2.5 py-1.5">
      <span className={labelCls}>{label}</span>
      <span className="flex items-center gap-1.5">
        <span className="font-mono text-[11px] text-ink-dim" dir="ltr">{String(form[key])}</span>
        <input type="color" value={String(form[key])} onChange={onText(key)}
          className="size-7 cursor-pointer rounded-md border border-line bg-transparent p-0" />
      </span>
    </label>
  );

  useEffect(() => {
    const el = tabRow.current;
    if (!el) return;
    const measure = () => {
      const max = el.scrollWidth - el.clientWidth;
      const pos = Math.abs(el.scrollLeft); // RTL reports negative offsets in Chrome
      setEdges({ start: pos > 1, end: max - pos > 1 });
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', measure); ro.disconnect(); };
  }, [open, tab]);

  return (
    <Modal open={open} title={editing ? t.dialog.editTitle(vehicle?.name ?? '') : t.dialog.addTitle}
      closeLabel={t.common.close} onClose={onClose} width="max-w-[690px]">
      <form onSubmit={submit} className="flex flex-col">
        {/* Tab strip: two rows, the ones without a table yet stay visible and say so. */}
        {/* One row that scrolls sideways when it runs out of room, so no tab is ever cut or pushed to a second line. */}
        <div className="relative border-b border-line">
          <div ref={tabRow} className="flex items-stretch gap-1.5 overflow-x-auto px-3 py-2 [scrollbar-width:thin]">
          {tabs.map((x) => (
            <button key={x.key} type="button" onClick={() => setTab(x.key)} aria-pressed={tab === x.key}
              className={`flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-3 text-[12px] font-semibold transition ${
                tab === x.key
                  ? 'bg-brand-soft text-brand-ink ring-1 ring-brand/40'
                  : 'text-ink-dim hover:bg-shell-2 hover:text-ink'}`}>
              {x.label}
              {x.soon && (
                <span className="shrink-0 rounded-full bg-shell-3 px-1.5 py-[1px] text-[9px] font-semibold text-ink-dim/80">{t.nav.soon}</span>
              )}
            </button>
            ))}
          </div>
          {edges.start && (
            <div aria-hidden className="pointer-events-none absolute inset-y-0 start-0 w-6 bg-gradient-to-r from-shell to-transparent rtl:bg-gradient-to-l" />
          )}
          {edges.end && (
            <div aria-hidden className="pointer-events-none absolute inset-y-0 end-0 w-6 bg-gradient-to-l from-shell to-transparent rtl:bg-gradient-to-r" />
          )}
        </div>

        <div className="min-h-[19rem] space-y-2.5 px-3 py-3">
          {tab === 'main' && (
            <>
              {row(<>
                {text('name', t.dialog.name)}
                {text('plate', t.dialog.plate)}
              </>)}
              {row(<>
                {text('speedLimitKmh', t.dialog.speedLimit, { type: 'number' })}
                {editing
                  ? <label className="flex items-center justify-between gap-2 rounded-lg bg-shell-2 px-2.5 py-2">
                      <span className={labelCls}>{t.dialog.gpsOn}</span>
                      <input type="checkbox" className="size-4 accent-brand" checked={form.gpsEnabled}
                        onChange={(e) => set('gpsEnabled')(e.target.checked)} />
                    </label>
                  : <label className="block space-y-1">
                      <span className={labelCls}>{t.dialog.imei}</span>
                      <input className={field} dir="ltr" inputMode="numeric" pattern="\d{15}" value={form.imei}
                        onChange={onText('imei')} placeholder={t.settings.imeiOptional} />
                    </label>}
              </>)}
            </>
          )}

          {tab === 'icons' && (
            <>
              <label className="block space-y-1">
                <span className={labelCls}>{t.dialog.iconType}</span>
                <select className={field} value={form.iconType} onChange={onText('iconType')}>
                  <option value="arrow">{t.dialog.iconArrow}</option>
                  <option value="side">{t.dialog.iconSide}</option>
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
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
              {row(<>
                {text('groupName', t.dialog.group)}
                {text('phone', t.dialog.phone, { dir: 'ltr' })}
              </>)}
              {row(<>
                {<DateField label={t.dialog.installDate} value={String(form.installDate)} onChange={set('installDate')} />}
                {text('registrationNo', t.dialog.registrationNo)}
              </>)}
              {row(<>
                {<DateField label={t.dialog.simActivatedAt} value={String(form.simActivatedAt)} onChange={set('simActivatedAt')} />}
                {<DateField label={t.dialog.simExpiresAt} value={String(form.simExpiresAt)} onChange={set('simExpiresAt')} />}
              </>)}
              {row(<>
                {text('vin', t.dialog.vin, { dir: 'ltr' })}
                {text('ownerName', t.dialog.owner)}
              </>)}
              {text('notes', t.dialog.notes)}
              {text('comment', t.dialog.comment)}
            </>
          )}

          {tab === 'accuracy' && (
            <>
              <label className="flex items-center justify-between gap-2 rounded-lg bg-shell-2 px-2.5 py-2">
                <span className={labelCls}>{t.dialog.gpsCheck}</span>
                <input type="checkbox" className="size-4 accent-brand" checked={form.gpsCheck}
                  onChange={(e) => set('gpsCheck')(e.target.checked)} />
              </label>
              {row(<>
                <label className="block space-y-1">
                  <span className={labelCls}>{t.dialog.detectMoveBy}</span>
                  <select className={field} value={form.detectMoveBy} onChange={onText('detectMoveBy')}>
                    <option value="gps">{t.dialog.byGps}</option>
                    <option value="ignition">{t.dialog.byIgnition}</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className={labelCls}>{t.dialog.detectSpeedBy}</span>
                  <select className={field} value={form.detectSpeedBy} onChange={onText('detectSpeedBy')}>
                    <option value="gps">{t.dialog.byGps}</option>
                    <option value="obd">{t.dialog.byObd}</option>
                  </select>
                </label>
              </>)}
              {row(<>
                {text('minMoveSpeedKmh', t.dialog.minMoveSpeed, { type: 'number' })}
                {text('fuelIncreaseThreshold', t.dialog.fuelIncrease, { type: 'number' })}
              </>)}
              {text('fuelTheftThreshold', t.dialog.fuelTheft, { type: 'number' })}
            </>
          )}

          {tab === 'trail' && (
            <div className="grid grid-cols-2 gap-2.5">
              {color('trailColor', t.dialog.trailColor)}
              {text('trailDistanceKm', t.dialog.trailDistance, { type: 'number' })}
            </div>
          )}

          {tabs.some(item => item.key === tab && item.soon) && (
            <div className="flex h-[17rem] flex-col items-center justify-center gap-2 text-center">
              <p className="text-[12.5px] font-semibold text-ink">{t.dialog.tabs[tab]}</p>
              <p className="max-w-[22rem] text-[11.5px] text-ink-dim">{t.dialog.soonHint}</p>
              <span className="rounded-full bg-shell-3 px-2 py-0.5 text-[10px] font-semibold text-ink-dim">{t.nav.soon}</span>
            </div>
          )}

          {error && <p className="text-[12px] font-semibold text-danger">{t.common.error}</p>}
        </div>

        <div className="flex gap-2 border-t border-line px-3 py-2.5">
          <button type="button" onClick={onClose}
            className="rounded-lg bg-shell-2 px-4 py-2 text-[12.5px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-3">{t.common.cancel}</button>
          <button disabled={busy}
            className="rounded-lg bg-brand px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-60">{t.dialog.save}</button>
        </div>
      </form>
    </Modal>
  );
}
