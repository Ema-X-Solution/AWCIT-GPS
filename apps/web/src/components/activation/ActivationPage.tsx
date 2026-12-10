'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useMe } from '@/lib/use-me';
import { useT } from '@/lib/i18n';
import type { Vehicle } from '@/lib/types';
import { ChevronIcon, DeviceIcon } from '@/components/ui/icons';

type Manufacturer = {
  id: string; slug: string; brand: string; model: string | null; fullName: string;
  protocolFamily: string; supported: boolean; _count: { commands: number };
};
type ApnPreset = { id: string; countryCode: string; operator: string; apnName: string; apnUsername: string };
type DeviceRow = { id: string; imei: string; model: string | null; protocol: string; vehicle: { id: string; name: string } | null };
type ConfigureResult = { id: string; status: string; commands: string[]; device: { id: string; imei: string } };

/**
 * The GPS activation screen: pick a device, its manufacturer and an APN preset, then تهيئة.
 * Nothing is sent yet: the server renders the manufacturer's SMS commands and records them as
 * prepared, and the screen shows them so they can be checked before an SMS gateway is wired.
 */
// The card floats over the map, exactly like the reference screen; Leaflet only loads in the browser.
const MapView = dynamic(() => import('@/components/map/MapView'), { ssr: false });

/** Stable props: a fresh list or handler on every render re-runs the map's effects. */
const NO_VEHICLES: Vehicle[] = [];
const NOOP = () => undefined;

/** The platform's chevron, drawn as a background image so the native arrow is replaced. */
const CHEVRON = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#6B7485" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
)}")`;
const CHEVRON_STYLE = { backgroundImage: CHEVRON, backgroundRepeat: 'no-repeat', backgroundPosition: 'left 10px center', backgroundSize: '16px 16px' } as const;

export function ActivationPage() {
  const m = useT().activation;
  const me = useMe();
  const [manufacturers, setManufacturers] = useState<Manufacturer[]>([]);
  const [presets, setPresets] = useState<ApnPreset[]>([]);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [manufacturerId, setManufacturerId] = useState('');
  const [presetId, setPresetId] = useState('');
  const [apnName, setApnName] = useState('');
  const [apnUsername, setApnUsername] = useState('');
  const [apnPassword, setApnPassword] = useState('');
  const [serverIp, setServerIp] = useState('');
  const [serverPort, setServerPort] = useState('5027');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ConfigureResult | null>(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [mf, ap, dv] = await Promise.all([
        api<Manufacturer[]>('/activation/manufacturers'),
        api<ApnPreset[]>('/activation/apn-presets'),
        api<DeviceRow[]>('/devices'),
      ]);
      if (!alive) return;
      setManufacturers(mf);
      setPresets(ap);
      setDevices(dv);
    })().catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, []);

  const manufacturer = useMemo(() => manufacturers.find((x) => x.id === manufacturerId), [manufacturers, manufacturerId]);
  const countries = useMemo(() => [...new Set(presets.map((p) => p.countryCode))], [presets]);
  const canConfigure = Boolean(deviceId && manufacturer?.supported && apnName.trim() && serverIp.trim());

  function pickPreset(id: string) {
    setPresetId(id);
    const preset = presets.find((p) => p.id === id);
    if (!preset) return;
    setApnName(preset.apnName);
    setApnUsername(preset.apnUsername);
  }

  async function configure() {
    setBusy(true);
    setError('');
    try {
      const out = await api<ConfigureResult>('/activation/configure', {
        method: 'POST',
        body: JSON.stringify({
          deviceId, manufacturerId,
          apnPresetId: presetId || undefined,
          apnName, apnUsername, apnPassword,
          serverIp, serverPort: Number(serverPort),
        }),
      });
      setResult(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative h-full overflow-hidden bg-shell">
      <MapView vehicles={NO_VEHICLES} selectedId={null} onSelect={NOOP} onOpen={NOOP} />

      <div className="absolute start-3 top-3 z-[1000] w-[330px] overflow-hidden rounded-[12px] bg-white shadow-[0_8px_24px_rgba(16,24,40,0.14)]">
        <header className="flex h-[52px] items-center gap-2 border-b border-[#EDF1F4] px-3">
          <button type="button" onClick={() => setOpen((v) => !v)} aria-label={m.title}
            className="grid size-6 place-items-center rounded-[6px] text-[#6B7485] hover:bg-[#F3F6F8]">
            <ChevronIcon className={open ? 'size-4 rotate-90' : 'size-4 -rotate-90'} />
          </button>
          <DeviceIcon className="size-4 text-[#0AA5CA]" />
          <h1 className="text-[14px] font-bold text-[#30313D]">{m.title}</h1>
        </header>

        {open && (
          <>
            <div className="max-h-[calc(100vh-160px)] space-y-[18px] overflow-y-auto px-3 py-4">
              <label className="block">
                <span className="mb-1 block text-[14px] font-normal text-[#30313D]">{m.device}</span>
                <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className="h-[34px] w-full appearance-none rounded-[10px] border border-[#DDE3E8] bg-white ps-3 pe-8 text-[14px] text-[#30313D] outline-none" style={CHEVRON_STYLE}>
                  <option value="">{m.devicePlaceholder}</option>
                  {devices.map((d) => (
                    <option key={d.id} value={d.id}>{d.vehicle?.name ? `${d.vehicle.name} — ${d.imei}` : d.imei}</option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[14px] font-normal text-[#30313D]">{m.manufacturer}</span>
                <select value={manufacturerId} onChange={(e) => setManufacturerId(e.target.value)} className="h-[34px] w-full appearance-none rounded-[10px] border border-[#DDE3E8] bg-white ps-3 pe-8 text-[14px] text-[#30313D] outline-none" style={CHEVRON_STYLE}>
                  <option value="">{m.manufacturerPlaceholder}</option>
                  {manufacturers.map((x) => (
                    <option key={x.id} value={x.id}>{x.supported ? x.fullName : `${x.fullName} (${m.unsupported})`}</option>
                  ))}
                </select>
                <span className="mt-1 block text-[12px] text-[#6B7485]">{m.manufacturerHint}</span>
              </label>

              <label className="block">
                <span className="mb-1 block text-[14px] font-normal text-[#30313D]">{m.apnConfig}</span>
                <select value={presetId} onChange={(e) => pickPreset(e.target.value)} className="h-[34px] w-full appearance-none rounded-[10px] border border-[#DDE3E8] bg-white ps-3 pe-8 text-[14px] text-[#30313D] outline-none" style={CHEVRON_STYLE}>
                  <option value="">{m.apnConfigPlaceholder}</option>
                  {countries.map((cc) => (
                    <optgroup key={cc} label={cc}>
                      {presets.filter((p) => p.countryCode === cc).map((p) => (
                        <option key={p.id} value={p.id}>{p.operator} — {p.apnName}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[14px] font-normal text-[#30313D]">{m.apnName}</span>
                <input value={apnName} onChange={(e) => setApnName(e.target.value)} dir="ltr" className="h-[30px] w-full rounded-[10px] border border-[#DDE3E8] bg-white px-3 text-[12px] text-[#30313D] outline-none" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[14px] font-normal text-[#30313D]">{m.apnUsername}</span>
                <input value={apnUsername} onChange={(e) => setApnUsername(e.target.value)} dir="ltr" className="h-[30px] w-full rounded-[10px] border border-[#DDE3E8] bg-white px-3 text-[12px] text-[#30313D] outline-none" />
              </label>
              <label className="block">
                <span className="mb-1 block text-[14px] font-normal text-[#30313D]">{m.apnPassword}</span>
                <input value={apnPassword} onChange={(e) => setApnPassword(e.target.value)} type="password" dir="ltr" className="h-[30px] w-full rounded-[10px] border border-[#DDE3E8] bg-white px-3 text-[12px] text-[#30313D] outline-none" />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-1 block text-[14px] font-normal text-[#30313D]">{m.serverIp}</span>
                  <input value={serverIp} onChange={(e) => setServerIp(e.target.value)} dir="ltr" placeholder="1.2.3.4" className="h-[30px] w-full rounded-[10px] border border-[#DDE3E8] bg-white px-3 text-[12px] text-[#30313D] outline-none" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[14px] font-normal text-[#30313D]">{m.serverPort}</span>
                  <input value={serverPort} onChange={(e) => setServerPort(e.target.value)} dir="ltr" inputMode="numeric" className="h-[30px] w-full rounded-[10px] border border-[#DDE3E8] bg-white px-3 text-[12px] text-[#30313D] outline-none" />
                </label>
              </div>

              {manufacturer && !manufacturer.supported && (
                <p className="rounded-[8px] bg-[#FFF4E5] px-2 py-1.5 text-[12px] text-[#8A5A00]">
                  {m.unsupportedNote(manufacturer.protocolFamily)}
                </p>
              )}
              {error && <p className="text-[12px] text-danger">{error}</p>}
            </div>

            <div className="flex items-center justify-end border-t border-[#EDF1F4] px-3 py-3">
              <button type="button" onClick={() => void configure()} disabled={!canConfigure || busy || me?.role !== 'admin'}
                className="h-[34px] rounded-[8px] bg-[#0AA5CA] px-[18px] text-[14px] font-normal text-white hover:bg-[#0894B6] disabled:opacity-50">
                {m.configure}
              </button>
            </div>
          </>
        )}
      </div>

      {result && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="max-h-[80vh] w-full max-w-[520px] overflow-y-auto rounded-[12px] bg-white p-4">
            <h2 className="mb-1 text-[14px] font-bold text-ink">{m.commandsTitle}</h2>
            <p className="mb-3 text-[11.5px] text-[#6B7485]">{m.noGateway}</p>
            <ol className="space-y-1 rounded-[8px] bg-shell p-3 text-[11.5px]" dir="ltr">
              {result.commands.map((c, i) => (
                <li key={i} className="font-mono text-ink">{i + 1}. {c}</li>
              ))}
            </ol>
            <div className="mt-3 flex justify-end">
              <button type="button" onClick={() => setResult(null)}
                className="h-[34px] rounded-[8px] bg-brand px-4 text-[12px] font-bold text-white">{m.close}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
