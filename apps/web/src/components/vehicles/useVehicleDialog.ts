'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { api, ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { CatalogItem, CatalogPage, Device, Vehicle } from '@/lib/types';
import { readError, useZodForm, type FieldPath } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { apiErrorMessage } from '@/lib/api-error';
import { identifierRefused } from '@/lib/vehicle-identifier';
import { deviceCatalog } from '@/lib/device-catalog';

type TabKey = 'main' | 'icons' | 'advanced' | 'sensors' | 'maintenance' | 'accuracy' | 'trail' | 'expenses' | 'cameras';

/** The platform's nine tabs, in its own order: the object form is the only place they live now that
 *  the read-only window is gone. الصيانة stays visible and switched off. */
const TABS: TabKey[] = ['main', 'icons', 'advanced', 'maintenance', 'accuracy', 'trail', 'sensors', 'expenses', 'cameras'];
/** Tabs that hold real columns today. */
const LIVE_TABS: TabKey[] = ['main', 'icons', 'advanced', 'sensors', 'accuracy', 'trail', 'expenses', 'cameras'];

export interface Form {
  name: string; plate: string; speedLimitKmh: string; imei: string; gpsEnabled: boolean;
  iconType: string; iconColorMoving: string; iconColorStopped: string; iconColorOffline: string;
  iconColorEngine: string; iconColorBlocked: string;
  groupName: string; phone: string; installDate: string; simActivatedAt: string; simExpiresAt: string;
  registrationNo: string; vin: string; ownerName: string; notes: string; comment: string;
  gpsCheck: boolean; detectMoveBy: string; detectSpeedBy: string; minMoveSpeedKmh: string;
  fuelIncreaseThreshold: string; fuelTheftThreshold: string;
  trailColor: string; trailDistanceKm: string;
  /** The activation block: on means the tracker is registered (or switched on) from this form. */
  activate: boolean; manufacturer: string; modelId: string; protocolId: string;
  apn: string; apnUsername: string; apnPassword: string;
}

const EMPTY: Form = {
  name: '', plate: '', speedLimitKmh: '100', imei: '', gpsEnabled: true,
  iconType: 'arrow', iconColorMoving: '#008000', iconColorStopped: '#ff0000', iconColorOffline: '#333333',
  iconColorEngine: '#eab308', iconColorBlocked: '#111827',
  groupName: '', phone: '', installDate: '', simActivatedAt: '', simExpiresAt: '',
  registrationNo: '', vin: '', ownerName: '', notes: '', comment: '',
  gpsCheck: true, detectMoveBy: 'gps', detectSpeedBy: 'gps', minMoveSpeedKmh: '6',
  fuelIncreaseThreshold: '10', fuelTheftThreshold: '10',
  trailColor: '#33cc33', trailDistanceKm: '2',
  activate: true, manufacturer: '', modelId: '', protocolId: '', apn: '', apnUsername: '', apnPassword: '',
};

const day = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '');

function fromVehicle(v: Vehicle): Form {
  return {
    ...EMPTY,
    name: v.name, plate: v.plate ?? '', speedLimitKmh: String(v.speedLimitKmh ?? 100),
    // The car's own tracker: the IMEI the list already carries, so the edit form opens on it.
    imei: v.imei ?? '',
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
    activate: true,
  };
}

/**
 * The vehicle form's rules. The only ones the screen enforced itself: a new vehicle that is being
 * activated needs its IMEI and the model that says which protocol the tracker speaks. An edit never
 * registers anything, so the block is not checked there.
 */
function vehicleSchema(messages: { imeiRequired: string; imeiInvalid: string; speedRange: string; outOfRange: string; modelRequired: string }, registering: boolean, storedImei: () => string) {
  return z.object({
    name: z.string(), plate: z.string(), speedLimitKmh: z.string(), imei: z.string(), gpsEnabled: z.boolean(),
    iconType: z.string(), iconColorMoving: z.string(), iconColorStopped: z.string(), iconColorOffline: z.string(),
    iconColorEngine: z.string(), iconColorBlocked: z.string(),
    groupName: z.string(), phone: z.string(), installDate: z.string(), simActivatedAt: z.string(), simExpiresAt: z.string(),
    registrationNo: z.string(), vin: z.string(), ownerName: z.string(), notes: z.string(), comment: z.string(),
    gpsCheck: z.boolean(), detectMoveBy: z.string(), detectSpeedBy: z.string(), minMoveSpeedKmh: z.string(),
    fuelIncreaseThreshold: z.string(), fuelTheftThreshold: z.string(),
    trailColor: z.string(), trailDistanceKm: z.string(),
    activate: z.boolean(), manufacturer: z.string(), modelId: z.string(), protocolId: z.string(),
    apn: z.string(), apnUsername: z.string(), apnPassword: z.string(),
  }).superRefine((draft, ctx) => {
    // The ranges the api enforces, checked here first: a value it would refuse is a value the form
    // should never send, and the operator reads the rule in Arabic instead of a 400.
    const range = (path: keyof Form, min: number, max: number) => {
      const value = Number(String(draft[path]).replace(',', '.'));
      if (String(draft[path]).trim() === '' || !Number.isFinite(value) || value < min || value > max) {
        ctx.addIssue({ code: 'custom', path: [path], message: path === 'speedLimitKmh' ? messages.speedRange : messages.outOfRange });
      }
    };
    range('speedLimitKmh', 10, 250);
    range('minMoveSpeedKmh', 0, 200);
    range('fuelIncreaseThreshold', 0, 100);
    range('fuelTheftThreshold', 0, 100);
    range('trailDistanceKm', 0, 50);
    // A tracker registered from this form is an IMEI: fifteen digits, nothing else. A gateway that
    // answers to a serial is registered from the activation screen, which takes any identifier.
    // The number is saved on the car whether or not the activation block is ticked, so it is read
    // as an IMEI the moment it is typed - a half-typed one is refused where it was typed, not by the
    // api after the save.
    const imei = draft.imei.trim();
    if (identifierRefused(imei, storedImei())) ctx.addIssue({ code: 'custom', path: ['imei'], message: messages.imeiInvalid });
    if (!registering || !draft.activate) return;
    if (!imei) ctx.addIssue({ code: 'custom', path: ['imei'], message: messages.imeiRequired });
    if (!draft.modelId) ctx.addIssue({ code: 'custom', path: ['modelId'], message: messages.modelRequired });
  });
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

/**
 * The vehicle dialog's state: the tabs, the catalog behind the activation block, and one form store
 * for the whole dialog. All nine tabs read that one store, so a value set on one tab is the value the
 * save sends; the store's own `watch` feeds the tab components, `setValue` writes them.
 */
export function useVehicleDialog({ open, onClose, vehicle, device, onSaved }: Props) {
  const t = useT();
  const [tab, setTab] = useState<TabKey>('main');
  const editing = !!vehicle;
  // The list polls, so the vehicle object is new on every position update. The dialog keys its state on
  // the car's id, never on that object: otherwise the form would reset and the tab would jump back to
  // the main one every time the car moved.
  const current = useRef(vehicle);
  current.current = vehicle;
  const tabRow = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  // The catalog behind the activation block: the same rows the activation screen registers from.
  const [manufacturers, setManufacturers] = useState<{ name: string; count: number }[]>([]);
  const [models, setModels] = useState<CatalogItem[]>([]);
  const [catalogBusy, setCatalogBusy] = useState(false);

  const imeiRequired = t.dialog.imeiRequired;
  const modelRequired = t.dialog.modelRequired;
  const imeiInvalid = t.errors.imeiInvalid;
  const speedRange = t.errors.speedRange;
  const outOfRange = t.errors.outOfRange;
  /** The identifier the form opened on, so an edit that leaves it alone neither checks nor sends it. */
  const storedImei = useRef('');
  const rules = useMemo(
    () => vehicleSchema({ imeiRequired, imeiInvalid, speedRange, outOfRange, modelRequired }, !editing, () => storedImei.current),
    [imeiRequired, imeiInvalid, speedRange, outOfRange, modelRequired, editing],
  );
  const store = useZodForm(rules, { defaultValues: EMPTY });
  const { watch, getValues, setValue, reset, handleSubmit, formState, setError, trigger } = store;
  const form = watch();
  const manufacturer = watch('manufacturer');

  useEffect(() => {
    if (!open) return;
    setTab('main');
    // The form opens with activation off: a vehicle saved without a tracker is the common case, and
    // nothing registers a device unless the operator asks for it.
    const opening = current.current;
    storedImei.current = opening?.imei ?? '';
    reset(opening ? fromVehicle(opening) : { ...EMPTY, activate: false });
  }, [open, vehicle?.id, reset]);

  // The tracker behind the edited car: the form opens on the IMEI, the manufacturer and the model
  // that are stored, not on an empty activation block. The vehicle row carries the IMEI; the
  // manufacturer is the catalog row the bound device points at.
  useEffect(() => {
    if (!open || !vehicle?.id) return;
    let alive = true;
    api<Device[]>(`/devices?vehicleId=${vehicle.id}`)
      .then((r) => {
        if (!alive) return;
        const bound = device ?? r[0] ?? null;
        const imei = bound?.imei ?? vehicle.imei ?? '';
        const modelId = bound?.modelId ?? null;
        if (imei && !getValues().imei) { storedImei.current = imei; setValue('imei', imei); }
        if (modelId && !getValues().modelId) setValue('modelId', modelId);
        if (!modelId || !bound?.model) return;
        return deviceCatalog<CatalogPage>(`/device-catalog?q=${encodeURIComponent(bound.model)}&limit=50`)
          .then((page) => {
            const row = page.items.find((i) => i.id === modelId) ?? page.items.find((i) => i.model === bound.model);
            if (!alive || !row) return;
            if (!getValues().manufacturer && row.manufacturer) setValue('manufacturer', row.manufacturer);
            if (!getValues().modelId) setValue('modelId', row.id);
          });
      })
      .catch(() => { /* no tracker, or a viewer: the block stays as it opens */ });
    return () => { alive = false; };
  }, [open, vehicle?.id, device?.id, setValue, getValues]);

  // Manufacturers are the catalog's own facets, so the list is the platform's list, not a copy.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    api<CatalogPage>('/device-catalog?limit=1&onlyAvailable=1')
      .then((page) => { if (alive) setManufacturers(page.facets.manufacturers); })
      .catch(() => { if (alive) setManufacturers([]); });
    return () => { alive = false; };
  }, [open]);

  // A manufacturer's models, so the second select never offers a device that cannot be registered.
  useEffect(() => {
    if (!open || !manufacturer) { setModels([]); return; }
    let alive = true;
    setCatalogBusy(true);
    api<CatalogPage>(`/device-catalog?limit=100&onlyAvailable=1&manufacturer=${encodeURIComponent(manufacturer)}`)
      .then((page) => { if (alive) setModels(page.items); })
      .catch(() => { if (alive) setModels([]); })
      .finally(() => { if (alive) setCatalogBusy(false); });
    return () => { alive = false; };
  }, [open, manufacturer]);

  /** The two writers the fields use: a text box's event, and a value from a select, a date or a switch. */
  const set = <K extends keyof Form>(key: K) => (value: Form[K]) => {
    setValue(key as FieldPath<Form>, value as never, { shouldDirty: true });
  };
  const onText = <K extends keyof Form>(key: K) => (e: { target: { value: string } }) => {
    setValue(key as FieldPath<Form>, e.target.value as never, { shouldDirty: true });
  };

  const tabs = useMemo(() => TABS.map((key) => ({
    key, label: t.dialog.tabs[key],
    // The three tabs that read a saved object stay switched off until the vehicle exists.
    disabled: !LIVE_TABS.includes(key) || (!vehicle && (key === 'sensors' || key === 'expenses')),
  })), [t, vehicle]);

  const pickedModel = useMemo(() => models.find((m) => m.id === form.modelId) ?? null, [models, form.modelId]);

  const submit = handleSubmit(async (values) => {
    const body = {
      name: values.name.trim(),
      plate: values.plate.trim() || null,
      speedLimitKmh: Number(values.speedLimitKmh) || 100,
      // The vehicle carries its own identifier: the IMEI typed here is saved on the car whether or not
      // the activation block is ticked, so the activation panel can register the device later from the
      // vehicle alone. It is the same field the block registers a device with today.
      electronUnitId: vehicle && values.imei.trim() === storedImei.current.trim() ? undefined : values.imei.trim() || null,
      iconType: values.iconType,
      iconColorMoving: values.iconColorMoving, iconColorStopped: values.iconColorStopped,
      iconColorOffline: values.iconColorOffline, iconColorEngine: values.iconColorEngine, iconColorBlocked: values.iconColorBlocked,
      groupName: values.groupName.trim() || null, phone: values.phone.trim() || null,
      installDate: values.installDate || null, simActivatedAt: values.simActivatedAt || null, simExpiresAt: values.simExpiresAt || null,
      registrationNo: values.registrationNo.trim() || null, vin: values.vin.trim() || null,
      ownerName: values.ownerName.trim() || null, notes: values.notes.trim() || null, comment: values.comment.trim() || null,
      gpsCheck: values.gpsCheck, detectMoveBy: values.detectMoveBy, detectSpeedBy: values.detectSpeedBy,
      minMoveSpeedKmh: Number(values.minMoveSpeedKmh) || 0,
      fuelIncreaseThreshold: Number(values.fuelIncreaseThreshold) || 0,
      fuelTheftThreshold: Number(values.fuelTheftThreshold) || 0,
      trailColor: values.trailColor, trailDistanceKm: Number(values.trailDistanceKm) || 0,
    };
    const sim = Object.fromEntries(Object.entries({
      apn: values.apn.trim(), apnUsername: values.apnUsername.trim(), apnPassword: values.apnPassword,
    }).filter(([, v]) => v !== ''));
    try {
      let saved: Vehicle;
      if (vehicle) {
        saved = await api<Vehicle>(`/vehicles/${vehicle.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        if (device && values.gpsEnabled !== device.enabled) {
          await api(`/devices/${device.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: values.gpsEnabled }) });
        }
        // The APN travels on the device row, which is where the activation screen writes it too.
        if (device && Object.keys(sim).length) {
          await api(`/devices/${device.id}`, { method: 'PATCH', body: JSON.stringify(sim) });
        }
      } else {
        saved = await api<Vehicle>('/vehicles', {
          method: 'POST',
          body: JSON.stringify({ name: body.name, plate: body.plate ?? undefined, speedLimitKmh: body.speedLimitKmh, electronUnitId: body.electronUnitId ?? undefined }),
        });
        saved = await api<Vehicle>(`/vehicles/${saved.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        // The activation block: the same registration the activation screen makes, from this form.
        if (values.activate && values.imei.trim() && pickedModel) {
          await api('/devices', {
            method: 'POST',
            body: JSON.stringify({
              imei: values.imei.trim(), vehicleId: saved.id,
              modelId: pickedModel.id, protocol: pickedModel.protocolId ?? undefined,
              ...sim,
            }),
          });
        }
      }
      notify.success(t.common.saved);
      onSaved(saved);
      onClose();
    } catch (e) {
      // A duplicate identifier is about one field, so it is read under that field: the api refuses
      // the save with a 409 naming the number, and the main tab is where the number is typed.
      if (e instanceof ApiError && e.status === 409) {
        setTab('main');
        setError('imei', { type: 'server', message: apiErrorMessage(e, t) });
        return;
      }
      notify.error(apiErrorMessage(e, t));
    }
  }, (errors) => {
    // The activation block lives on the main tab, so a refusal there has to bring that tab forward.
    if (errors.imei || errors.modelId) setTab('main');
  });

  /**
   * The message for the activation block. The IMEI is not repeated here: it is read under the field
   * it was typed in, and a second copy lower down the tab only made the same sentence look like two
   * different problems.
   */
  const error = readError(formState.errors, 'modelId');
  /** The message under one field, so a rule that fails is read where it was typed. */
  const fieldError = (name: keyof Form) => readError(formState.errors, name);

  return {
    t, tab, setTab, form, busy: formState.isSubmitting, error,
    editing, tabRow, edges, setEdges, set, onText, fieldError, trigger,
    tabs, submit, manufacturers, models, catalogBusy, pickedModel,
  };
}
