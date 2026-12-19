'use client';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Device, Vehicle } from '@/lib/types';

type TabKey = 'main' | 'icons' | 'advanced' | 'accuracy' | 'trail' | 'sensors' | 'maintenance' | 'expenses' | 'cameras';

/** Tabs that hold real columns today, and the ones that wait for their tables. */
const LIVE_TABS: TabKey[] = ['main', 'icons', 'advanced', 'accuracy', 'trail'];
const SOON_TABS: TabKey[] = ['sensors', 'maintenance', 'expenses', 'cameras'];

export interface Form {
  name: string; plate: string; speedLimitKmh: string; imei: string; gpsEnabled: boolean;
  iconType: string; iconColorMoving: string; iconColorStopped: string; iconColorOffline: string;
  iconColorEngine: string; iconColorBlocked: string;
  groupName: string; phone: string; installDate: string; simActivatedAt: string; simExpiresAt: string;
  registrationNo: string; vin: string; ownerName: string; notes: string; comment: string;
  gpsCheck: boolean; detectMoveBy: string; detectSpeedBy: string; minMoveSpeedKmh: string;
  fuelIncreaseThreshold: string; fuelTheftThreshold: string;
  trailColor: string; trailDistanceKm: string;
}

const EMPTY: Form = {
  name: '', plate: '', speedLimitKmh: '100', imei: '', gpsEnabled: true,
  iconType: 'arrow', iconColorMoving: '#22c55e', iconColorStopped: '#ef4444', iconColorOffline: '#111827',
  iconColorEngine: '#84cc16', iconColorBlocked: '#111827',
  groupName: '', phone: '', installDate: '', simActivatedAt: '', simExpiresAt: '',
  registrationNo: '', vin: '', ownerName: '', notes: '', comment: '',
  gpsCheck: true, detectMoveBy: 'gps', detectSpeedBy: 'gps', minMoveSpeedKmh: '6',
  fuelIncreaseThreshold: '10', fuelTheftThreshold: '10',
  trailColor: '#33cc33', trailDistanceKm: '2',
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
    trailColor: v.trailColor ?? EMPTY.trailColor, trailDistanceKm: String(v.trailDistanceKm ?? 2),
  };
}

export interface Props {
  open: boolean;
  onClose: () => void;
  /** The vehicle to edit; omit to add a new one. */
  vehicle?: Vehicle | null;
  /** The tracker bound to the edited vehicle, when there is one. */
  device?: Device | null;
  onSaved: (vehicle: Vehicle) => void;
}

export function useVehicleDialog({ open, onClose, vehicle, device, onSaved }: Props) {
  const t = useT();
  const [tab, setTab] = useState<TabKey>('main');
  const [form, setForm] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const editing = !!vehicle;
  // The tab row scrolls sideways when the dialog is narrow; fade the edge that still holds more tabs.
  const tabRow = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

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
      trailColor: form.trailColor, trailDistanceKm: Number(form.trailDistanceKm) || 0,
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
  return {
    t, tab, setTab, form, busy, error,
    editing, tabRow, edges, setEdges, set, onText,
    tabs, submit,
  };
}
