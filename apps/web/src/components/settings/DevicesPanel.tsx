'use client';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Device, Vehicle } from '@/lib/types';

const input = 'rounded-lg border border-navy-700 bg-navy-950 px-3 py-2 text-sm outline-none focus:border-electric';

export function DevicesPanel({ devices, vehicles, onChange }: { devices: Device[]; vehicles: Vehicle[]; onChange: () => void }) {
  const t = useT();
  const [imei, setImei] = useState('');
  const [vehicleId, setVehicleId] = useState('');

  async function add(e: FormEvent) {
    e.preventDefault();
    await api('/devices', { method: 'POST', body: JSON.stringify({ imei, vehicleId: vehicleId || undefined, model: 'FMB920' }) });
    setImei(''); onChange();
  }
  async function assign(id: string, value: string) {
    await api(`/devices/${id}`, { method: 'PATCH', body: JSON.stringify({ vehicleId: value || null }) });
    onChange();
  }

  return (
    <section>
      <h2 className="mb-3 font-bold text-white">{t.settings.devices}</h2>
      <form onSubmit={add} className="mb-4 flex flex-wrap gap-2">
        <input className={`${input} w-56`} dir="ltr" placeholder={t.settings.imei} pattern="\d{15}" required value={imei} onChange={(e) => setImei(e.target.value)} />
        <select className={input} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
          <option value="">{t.settings.unassigned}</option>
          {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <button className="rounded-lg bg-electric px-4 py-2 text-sm font-bold text-white hover:bg-electric-600">{t.settings.add}</button>
      </form>
      <ul className="divide-y divide-navy-800 rounded-xl border border-navy-800 bg-navy-900">
        {devices.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <span dir="ltr" className="font-mono text-white">{d.imei}</span>
            <span className="text-xs text-silver-dim">{d.lastSeenAt ? formatTime(d.lastSeenAt, t.dateLocale) : t.common.never}</span>
            <select className={input} value={d.vehicleId ?? ''} onChange={(e) => assign(d.id, e.target.value)}>
              <option value="">{t.settings.unassigned}</option>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}
