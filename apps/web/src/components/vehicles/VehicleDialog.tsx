'use client';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Device, Vehicle } from '@/lib/types';
import { Modal } from '../ui/Modal';

const field = 'w-full rounded-lg bg-shell-2 px-2.5 py-2 text-[12.5px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';
const labelCls = 'text-[11.5px] font-semibold text-ink-dim';

type TabKey = 'main' | 'icons' | 'advanced' | 'accuracy' | 'trail' | 'sensors' | 'maintenance' | 'expenses' | 'cameras';

/** Tabs that hold real columns today, and the ones that wait for their tables. */
const LIVE_TABS: TabKey[] = ['main', 'icons', 'advanced', 'accuracy', 'trail'];
const SOON_TABS: TabKey[] = ['sensors', 'maintenance', 'expenses', 'cameras'];

interface Form {
  name: string; plate: string; speedLimitKmh: string; imei: string; gpsEnabled: boolean;
  iconType: string; iconColorMoving: string; iconColorStopped: string; iconColorOffline: string;
  iconColorEngine: string; iconColorBlocked: string;
  groupName: string; phone: string; installDate: string; simActivatedAt: string; simExpiresAt: string;
  registrationNo: string; vin: string; ownerName: string; notes: string; comment: string;
  gpsCheck: boolean; detectMoveBy: string; detectSpeedBy: string; minMoveSpeedKmh: string;
  fuelIncreaseThreshold: string; fuelTheftThreshold: string;
  trailColor: string; trailLength: string;
}

const EMPTY: Form = {
  name: '', plate: '', speedLimitKmh: '100', imei: '', gpsEnabled: true,
  iconType: 'arrow', iconColorMoving: '#22c55e', iconColorStopped: '#ef4444', iconColorOffline: '#111827',
  iconColorEngine: '#84cc16', iconColorBlocked: '#111827',
  groupName: '', phone: '', installDate: '', simActivatedAt: '', simExpiresAt: '',
  registrationNo: '', vin: '', ownerName: '', notes: '', comment: '',
  gpsCheck: true, detectMoveBy: 'gps', detectSpeedBy: 'gps', minMoveSpeedKmh: '6',
  fuelIncreaseThreshold: '10', fuelTheftThreshold: '10',
  trailColor: '#33cc33', trailLength: '5',
};

const day = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '');

function fromVehicle(v: Vehicle): Form {
  return {
    ...EMPTY,
    name: v.name, plate: v.plate ?? '', speedLimitKmh: String(v.speedLimitKmh ?? 100),
    iconType: v.iconType ?? 'arrow',
    iconColorMoving: v.iconColorMoving ?? EMPTY.iconColorMoving, iconColorStopped: v.iconColorStopped ?? EMPTY.iconColorStopped,
    iconColorOffline: v.iconColorOffline ?? EMPTY.iconColorOffline, iconColorEngine: v.iconColorEngine ?? EMPTY.iconColorEngine,
    iconColorBlocked: v.iconColorBlocked ?? EMPTY.iconColorBlocked,
    groupName: v.groupName ?? '', phone: v.phone ?? '',
    installDate: day(v.installDate), simActivatedAt: day(v.simActivatedAt), simExpiresAt: day(v.simExpiresAt),
    registrationNo: v.registrationNo ?? '', vin: v.vin ?? '', ownerName: v.ownerName ?? '',
    notes: v.notes ?? '', comment: v.comment ?? '',
    gpsCheck: v.gpsCheck ?? true, detectMoveBy: v.detectMoveBy ?? 'gps', detectSpeedBy: v.detectSpeedBy ?? 'gps',
    minMoveSpeedKmh: String(v.minMoveSpeedKmh ?? 6),
    fuelIncreaseThreshold: String(v.fuelIncreaseThreshold ?? 10), fuelTheftThreshold: String(v.fuelTheftThreshold ?? 10),
    trailColor: v.trailColor ?? EMPTY.trailColor, trailLength: String(v.trailLength ?? 5),
  };
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** The vehicle to edit; omit to add a new one. */
  vehicle?: Vehicle | null;
  /** The tracker bound to the edited vehicle, when there is one. */
  device?: Device | null;
  onSaved: (vehicle: Vehicle) => void;
}

/**
 * The add/edit vehicle dialog, in the tabs the platform AWCIT compares with uses.
 * The five live tabs read and write real columns; the rest say so instead of pretending.
 */
export function VehicleDialog({ open, onClose, vehicle, device, onSaved }: Props) {
  const t = useT();
  const [tab, setTab] = useState<TabKey>('main');
  const [form, setForm] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const editing = !!vehicle;

  useEffect(() => {
    if (!open) return;
    setTab('main'); setError(false); setBusy(false);
    setForm(vehicle ? fromVehicle(vehicle) : EMPTY);
  }, [open, vehicle]);

  const set = <K extends keyof Form>(key: K) => (value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const onText = <K extends keyof Form>(key: K) => (e: { target: { value: string } }) => set(key)(e.target.value as Form[K]);

  const tabs = useMemo(() => [
    ...LIVE_TABS.map((key) => ({ key, label: t.dialog.tabs[key], soon: false })),
    ...SOON_TABS.map((key) => ({ key, label: t.dialog.tabs[key], soon: true })),
  ], [t]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(false);
    const body = {
      name: form.name.trim(),
      plate: form.plate.trim() || null,
      speedLimitKmh: Number(form.speedLimitKmh) || 100,
      iconType: form.iconType,
      iconColorMoving: form.iconColorMoving, iconColorStopped: form.iconColorStopped,
      iconColorOffline: form.iconColorOffline, iconColorEngine: form.iconColorEngine, iconColorBlocked: form.iconColorBlocked,
      groupName: form.groupName.trim() || null, phone: form.phone.trim() || null,
      installDate: form.installDate || null, simActivatedAt: form.simActivatedAt || null, simExpiresAt: form.simExpiresAt || null,
      registrationNo: form.registrationNo.trim() || null, vin: form.vin.trim() || null,
      ownerName: form.ownerName.trim() || null, notes: form.notes.trim() || null, comment: form.comment.trim() || null,
      gpsCheck: form.gpsCheck, detectMoveBy: form.detectMoveBy, detectSpeedBy: form.detectSpeedBy,
      minMoveSpeedKmh: Number(form.minMoveSpeedKmh) || 0,
      fuelIncreaseThreshold: Number(form.fuelIncreaseThreshold) || 0,
      fuelTheftThreshold: Number(form.fuelTheftThreshold) || 0,
      trailColor: form.trailColor, trailLength: Number(form.trailLength) || 0,
    };
    try {
      let saved: Vehicle;
      if (vehicle) {
        saved = await api<Vehicle>(`/vehicles/${vehicle.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        if (device && form.gpsEnabled !== device.enabled) {
          await api(`/devices/${device.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: form.gpsEnabled }) });
        }
      } else {
        saved = await api<Vehicle>('/vehicles', {
          method: 'POST',
          body: JSON.stringify({ name: body.name, plate: body.plate ?? undefined, speedLimitKmh: body.speedLimitKmh }),
        });
        saved = await api<Vehicle>(`/vehicles/${saved.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        if (form.imei.trim()) {
          await api('/devices', { method: 'POST', body: JSON.stringify({ imei: form.imei.trim(), vehicleId: saved.id, model: 'FMB920' }) });
        }
      }
      onSaved(saved);
      onClose();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const row = (children: React.ReactNode) => <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">{children}</div>;
  const text = (key: keyof Form, label: string, extra?: { type?: string; dir?: string; placeholder?: string }) => (
    <label className="block space-y-1">
      <span className={labelCls}>{label}</span>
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

  return (
    <Modal open={open} title={editing ? t.dialog.editTitle(vehicle?.name ?? '') : t.dialog.addTitle}
      closeLabel={t.common.close} onClose={onClose} width="max-w-[690px]">
      <form onSubmit={submit} className="flex flex-col">
        {/* Tab strip: two rows, the ones without a table yet stay visible and say so. */}
        <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
          {tabs.map((x) => (
            <button key={x.key} type="button" onClick={() => setTab(x.key)} aria-pressed={tab === x.key}
              className={`rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition ${
                tab === x.key ? 'bg-brand-soft text-brand-ink' : 'text-ink-dim hover:bg-shell-2 hover:text-ink'}`}>
              {x.label}
              {x.soon && <span className="ms-1 rounded-full bg-shell-3 px-1.5 py-0.5 text-[9px] font-semibold">{t.nav.soon}</span>}
            </button>
          ))}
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
                {text('installDate', t.dialog.installDate, { type: 'date' })}
                {text('registrationNo', t.dialog.registrationNo)}
              </>)}
              {row(<>
                {text('simActivatedAt', t.dialog.simActivatedAt, { type: 'date' })}
                {text('simExpiresAt', t.dialog.simExpiresAt, { type: 'date' })}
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
              {text('trailLength', t.dialog.trailLength, { type: 'number' })}
            </div>
          )}

          {SOON_TABS.includes(tab) && (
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
