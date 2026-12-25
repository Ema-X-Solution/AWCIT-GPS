'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { APN_PRESETS } from '@/lib/activation-panel';
import { activationErrors, submitActivation, type ActivationErrors } from '@/lib/activation-request';
import { CatalogItem, CatalogPage, Device, Vehicle } from '@/lib/types';
import { Select, T, paletteVars } from '@/components/reports/injaz-ui';
import { ChevronIcon, DeviceIcon, ListIcon } from '@/components/ui/icons';
import { notify } from '@/components/ui/toast';
import { deviceCatalog } from '@/lib/device-catalog';
import { vehiclesOnce } from '@/lib/use-vehicles';

/**
 * The activation panel: one vehicle that has no device yet, the model of the tracker that goes on it,
 * and the APN when one is known. One column, one button, one transaction.
 *
 * There is no device field and no IMEI field. The vehicle is the identity - the api reads the
 * identifier from the vehicle record - so the panel never asks for a number the vehicle is supposed
 * to already carry, and it says so plainly when the vehicle carries none.
 */
export function ActivationPanel() {
  const t = useT();
  const a = t.activationPanel;
  const { theme } = useTheme();
  const router = useRouter();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [manufacturers, setManufacturers] = useState<{ name: string; count: number }[]>([]);
  const [models, setModels] = useState<CatalogItem[]>([]);
  const [vehicleId, setVehicleId] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [modelId, setModelId] = useState('');
  const [configId, setConfigId] = useState('');
  const [apn, setApn] = useState('');
  const [apnUsername, setApnUsername] = useState('');
  const [apnPassword, setApnPassword] = useState('');
  const [errors, setErrors] = useState<ActivationErrors>({});
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  // The vehicles, the devices that already claim one, and the manufacturers the catalog offers. A
  // vehicle with a device is not a candidate here: activating it is what the device screens do.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [list, cars, catalog] = await Promise.all([
          api<{ rows: Device[] }>('/devices?limit=200&offset=0'),
          vehiclesOnce(),
          deviceCatalog<CatalogPage>('/device-catalog?limit=1&onlyAvailable=1'),
        ]);
        if (!alive) return;
        setDevices(list.rows ?? []);
        setVehicles(cars ?? []);
        setManufacturers(catalog.facets?.manufacturers ?? []);
      } catch {
        if (alive) { setDevices([]); setVehicles([]); }
      }
    })();
    return () => { alive = false; };
  }, [reload]);

  // The models of the chosen manufacturer, from the catalog: a model whose protocol is switched off
  // is never offered, because a device of it could not report.
  useEffect(() => {
    let alive = true;
    if (!manufacturer) { setModels([]); return () => { alive = false; }; }
    void (async () => {
      try {
        const page = await deviceCatalog<CatalogPage>(`/device-catalog?limit=100&onlyAvailable=1&manufacturer=${encodeURIComponent(manufacturer)}`);
        if (alive) setModels(page.items ?? []);
      } catch {
        if (alive) setModels([]);
      }
    })();
    return () => { alive = false; };
  }, [manufacturer]);

  const vehicleOptions = useMemo(() => {
    const taken = new Set(devices.map((d) => d.vehicleId).filter((id): id is string => Boolean(id)));
    return vehicles.filter((v) => !taken.has(v.id)).map((v) => ({ key: v.id, label: v.name }));
  }, [vehicles, devices]);

  const modelOptions = useMemo(
    () => models.map((m) => ({ key: m.id, label: m.displayName })),
    [models],
  );

  // Choosing the APN configuration fills the APN name, which stays editable.
  useEffect(() => {
    const preset = APN_PRESETS.find((p) => p.key === configId);
    if (preset) setApn(preset.apn);
  }, [configId]);

  /** A change to a field clears its message, and any change drops the last failure line. */
  function edit(next: () => void, field?: keyof ActivationErrors) {
    next();
    setFailed('');
    if (field) setErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  async function activate() {
    const input = { vehicleId, modelId, configId, apn, apnUsername, apnPassword };
    const missing = activationErrors(input);
    setErrors(missing);
    setFailed('');
    if (Object.keys(missing).length > 0) return;

    setBusy(true);
    try {
      const result = await submitActivation(input);
      if (result.ok) {
        setVehicleId(''); setModelId(''); setConfigId('');
        setApn(''); setApnUsername(''); setApnPassword('');
        notify.success(a.activated);
        setReload((n) => n + 1);
      } else {
        setErrors(result.errors);
        setFailed(result.errors.imei ? a.imeiMissing : result.message || t.common.error);
      }
    } catch {
      setFailed(t.common.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="activation-panel" style={{ ...paletteVars(theme), display: 'flex', flexDirection: 'column', minHeight: 0, background: T.white, fontFamily: T.font }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 56, flexShrink: 0, paddingInline: 12, borderBottom: `1px solid ${T.line}` }}>
        <button type="button" onClick={() => router.back()} aria-label={a.back} title={a.back} data-testid="activation-back"
          style={{ display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: 8, color: T.dim }}>
          <ChevronIcon className="size-4 rotate-180 rtl:rotate-0" />
        </button>
        <span style={{ display: 'inline-flex', color: T.accent }}><DeviceIcon className="size-4" /></span>
        <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 500, color: T.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.title}</span>
        <Link href="/devices" aria-label={a.toTable} title={a.toTable}
          style={{ display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: 8, color: T.dim }}>
          <ListIcon className="size-4" />
        </Link>
      </div>

      <div style={{ minHeight: 0, flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Field label={a.vehicle} error={errors.vehicleId && a.vehicleRequiredMessage}>
          <Select value={vehicleId} options={vehicleOptions} onChange={(id) => edit(() => setVehicleId(id), 'vehicleId')}
            placeholder={vehicleOptions.length ? a.chooseVehicle : a.noVehicles} searchable width="100%"
            placeholderColor={T.dim} invalid={Boolean(errors.vehicleId)} />
        </Field>

        <Field label={a.manufacturer}>
          <Select value={manufacturer} options={manufacturers.map((m) => ({ key: m.name, label: m.name }))}
            onChange={(name) => edit(() => { setManufacturer(name); setModelId(''); })}
            placeholder={a.chooseManufacturer} searchable width="100%" placeholderColor={T.dim} />
        </Field>

        <Field label={a.model} error={errors.modelId && a.modelRequiredMessage}>
          <Select value={modelId} options={modelOptions} onChange={(id) => edit(() => setModelId(id), 'modelId')}
            placeholder={a.chooseModel} searchable width="100%" placeholderColor={T.dim}
            invalid={Boolean(errors.modelId)} disabled={!manufacturer} />
        </Field>

        <Field label={a.apnConfig}>
          <Select value={configId} options={APN_PRESETS.map((p) => ({ key: p.key, label: `${p.carrier} — ${p.country}` }))}
            onChange={(id) => edit(() => setConfigId(id))} placeholder={a.chooseApn} searchable width="100%" placeholderColor={T.dim} />
        </Field>

        <Field label={a.apn}>
          <input value={apn} onChange={(e) => edit(() => setApn(e.target.value))} placeholder={a.apnPlaceholder} style={fieldStyle} data-testid="activation-apn-name" />
        </Field>
        <Field label={a.apnUser}>
          <input value={apnUsername} onChange={(e) => edit(() => setApnUsername(e.target.value))} placeholder={a.apnUserPlaceholder} style={fieldStyle} />
        </Field>
        <Field label={a.apnPass}>
          <input type="password" value={apnPassword} onChange={(e) => edit(() => setApnPassword(e.target.value))} placeholder={a.apnPassPlaceholder} style={fieldStyle} />
        </Field>

        {failed && <p role="alert" style={{ fontSize: 12, color: '#DF1B41' }}>{failed}</p>}
      </div>

      <div style={{ flexShrink: 0, padding: 12, borderTop: `1px solid ${T.line}` }}>
        <button type="button" data-testid="activation-activate" disabled={busy} onClick={() => void activate()}
          style={{ height: 34, width: '100%', borderRadius: 8, background: T.accent, color: '#fff', fontSize: 13, fontWeight: 600, opacity: busy ? 0.7 : 1 }}>
          {a.activate}
        </button>
      </div>
    </div>
  );
}

const fieldStyle = {
  width: '100%', height: 34, borderRadius: 10, paddingInline: 12, fontSize: 12,
  border: `1px solid ${T.line}`, background: T.white, color: T.ink, outline: 'none',
} as const;

/** One labelled field: the label above the control, an optional quiet hint, and its own error line. */
function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | false; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 500, color: T.ink }}>{label}</span>
      {children}
      {hint && <span style={{ fontSize: 10.5, color: T.dim }}>{hint}</span>}
      {error && <span style={{ fontSize: 11, color: '#DF1B41' }}>{error}</span>}
    </div>
  );
}
