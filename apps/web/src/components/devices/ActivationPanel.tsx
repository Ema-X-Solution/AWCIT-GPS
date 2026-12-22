'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { APN_PRESETS, MANUFACTURERS, manufacturerOf } from '@/lib/activation-panel';
import { submitActivation, type ActivationErrors } from '@/lib/activation-prepare';
import { Device, Vehicle } from '@/lib/types';
import { Select, T, paletteVars } from '@/components/reports/injaz-ui';
import { ChevronIcon, CloseIcon, DeviceIcon, ListIcon } from '@/components/ui/icons';

/**
 * The activation panel, drawn the way the platform AWCIT compares with draws it: the map's own list
 * column turns into it, so the map stays where it was and the column is the one thing that changes.
 *
 * One column of the six labelled fields and «تهيئة». No tabs, no name, no IMEI, no phone number, and no
 * device of its own: every device in the list already exists, and preparing one records the APN
 * configuration on it.
 */
export function ActivationPanel() {
  const t = useT();
  const a = t.activationPanel;
  const { theme } = useTheme();
  const router = useRouter();
  const [devices, setDevices] = useState<Device[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [configId, setConfigId] = useState('');
  const [apnName, setApnName] = useState('');
  const [apnUsername, setApnUsername] = useState('');
  const [apnPassword, setApnPassword] = useState('');
  const [errors, setErrors] = useState<ActivationErrors>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState('');

  // The devices the operator can prepare, and the vehicles that name them in the list.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [list, cars] = await Promise.all([
          api<{ rows: Device[] }>('/devices?limit=200&offset=0'),
          api<Vehicle[]>('/vehicles'),
        ]);
        if (!alive) return;
        setDevices(list.rows ?? []);
        setVehicles(cars ?? []);
      } catch {
        if (alive) setDevices([]);
      }
    })();
    return () => { alive = false; };
  }, []);

  const vehicleName = useMemo(() => {
    const byId = new Map(vehicles.map((v) => [v.id, v.name]));
    return (id: string | null | undefined) => (id ? byId.get(id) ?? '' : '');
  }, [vehicles]);

  // The manufacturer narrows the devices: only the brands AWCIT sells are listed, so the choice is a
  // filter rather than a note.
  const deviceOptions = useMemo(() => devices
    .filter((d) => !manufacturer || manufacturerOf(d.model ?? '') === manufacturer)
    .map((d) => {
      const car = vehicleName(d.vehicleId);
      return { key: d.id, label: car ? `${car} · ${d.imei}` : d.imei };
    }), [devices, manufacturer, vehicleName]);

  // Choosing the APN configuration fills the APN name, which stays editable.
  useEffect(() => {
    const preset = APN_PRESETS.find((p) => p.key === configId);
    if (preset) setApnName(preset.apn);
  }, [configId]);

  const chosenDevice = deviceOptions.find((o) => o.key === deviceId);
  const chosenConfig = APN_PRESETS.find((p) => p.key === configId);

  /** A change to the device clears its message, and any change drops the last success line. */
  function edit(next: () => void, field?: keyof ActivationErrors) {
    next();
    setSaved(false);
    if (field) setErrors((prev) => ({ ...prev, [field]: undefined }));
  }

  async function prepare() {
    setBusy(true);
    setFailed('');
    setSaved(false);
    try {
      const result = await submitActivation({ deviceId, configId, apnName, apnUsername, apnPassword });
      if (result.ok) {
        setErrors({});
        setSaved(true);
      } else {
        setErrors(result.errors);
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
        <Field label={a.device} error={errors.deviceId && a.deviceRequiredMessage}>
          {chosenDevice ? (
            <div data-testid="activation-device-chip"
              style={{ display: 'flex', alignItems: 'center', gap: 6, height: 34, borderRadius: 10, border: `1px solid ${errors.deviceId ? '#DF1B41' : T.line}`, background: T.field, paddingInline: 10 }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: T.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{chosenDevice.label}</span>
              <button type="button" onClick={() => edit(() => setDeviceId(''))} aria-label={a.clearDevice} title={a.clearDevice}
                style={{ display: 'grid', placeItems: 'center', width: 20, height: 20, borderRadius: 6, color: T.dim }}>
                <CloseIcon className="size-3.5" />
              </button>
            </div>
          ) : (
            <Select value={deviceId} options={deviceOptions} onChange={(id) => edit(() => setDeviceId(id), 'deviceId')}
              placeholder={a.chooseDevice} searchable width="100%" placeholderColor={T.dim} invalid={Boolean(errors.deviceId)} />
          )}
        </Field>

        <Field label={a.manufacturer} hint={a.manufacturerHint}>
          <Select value={manufacturer} options={MANUFACTURERS.map((m) => ({ key: m.key, label: m.label }))}
            onChange={setManufacturer} placeholder={a.chooseManufacturer} searchable width="100%" placeholderColor={T.dim} />
        </Field>

        <Field label={a.apnConfig}>
          <Select value={configId} options={APN_PRESETS.map((p) => ({ key: p.key, label: `${p.carrier} — ${p.country}` }))}
            onChange={(id) => edit(() => setConfigId(id))} placeholder={a.chooseApn} searchable width="100%" placeholderColor={T.dim} />
        </Field>

        <Field label={a.apn}>
          <input value={apnName} onChange={(e) => setApnName(e.target.value)} placeholder={a.apnPlaceholder} style={fieldStyle} data-testid="activation-apn-name" />
        </Field>
        <Field label={a.apnUser}>
          <input value={apnUsername} onChange={(e) => setApnUsername(e.target.value)} placeholder={a.apnUserPlaceholder} style={fieldStyle} />
        </Field>
        <Field label={a.apnPass}>
          <input type="password" value={apnPassword} onChange={(e) => setApnPassword(e.target.value)} placeholder={a.apnPassPlaceholder} style={fieldStyle} />
        </Field>

        {failed && <p role="alert" style={{ fontSize: 12, color: '#DF1B41' }}>{failed}</p>}
        {saved && !failed && (
          <p role="status" data-testid="activation-saved" style={{ fontSize: 12, color: '#0E8A5F' }}>{a.saved}</p>
        )}
      </div>

      <div style={{ flexShrink: 0, padding: 12, borderTop: `1px solid ${T.line}` }}>
        <button type="button" data-testid="activation-prepare" disabled={busy} onClick={() => void prepare()}
          style={{ height: 34, width: '100%', borderRadius: 8, background: T.accent, color: '#fff', fontSize: 13, fontWeight: 600, opacity: busy ? 0.7 : 1 }}>
          {a.prepare}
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
