'use client';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';

const field = 'w-full rounded-lg bg-shell px-3 py-2 text-sm text-ink ring-1 ring-line outline-none focus:ring-brand';

interface Props {
  vehicles: Vehicle[];
  center: { lat: number; lon: number } | null;
  radiusM: number;
  onRadius: (m: number) => void;
  onSaved: () => void;
}

export function GeofenceForm({ vehicles, center, radiusM, onRadius, onSaved }: Props) {
  const t = useT();
  const [name, setName] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [enter, setEnter] = useState(true);
  const [exit, setExit] = useState(true);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!center) return;
    await api('/geofences', {
      method: 'POST',
      body: JSON.stringify({ name, centerLat: center.lat, centerLon: center.lon, radiusM, alertOnEnter: enter, alertOnExit: exit, vehicleIds: ids }),
    });
    setName(''); setIds([]);
    onSaved();
  }
  const toggle = (id: string) => setIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <form onSubmit={submit} className="space-y-3 border-b border-line p-3">
      <h2 className="font-bold text-ink">{t.geofences.add}</h2>
      <p className={`text-xs ${center ? 'font-semibold text-brand-strong' : 'text-ink-dim'}`}>{center ? `${center.lat.toFixed(5)}, ${center.lon.toFixed(5)}` : t.geofences.hint}</p>
      <input className={field} placeholder={t.geofences.name} required value={name} onChange={(e) => setName(e.target.value)} />
      <label className="block space-y-1 text-xs">
        <span>{t.geofences.radius}: {radiusM}</span>
        <input type="range" dir="ltr" min={50} max={5000} step={50} value={radiusM} onChange={(e) => onRadius(Number(e.target.value))} className="w-full accent-brand" />
      </label>
      <fieldset className="space-y-1 text-sm">
        <legend className="mb-1 text-xs text-ink-dim">{t.geofences.vehicles}</legend>
        {vehicles.map((v) => (
          <label key={v.id} className="flex items-center gap-2"><input type="checkbox" checked={ids.includes(v.id)} onChange={() => toggle(v.id)} /> {v.name}</label>
        ))}
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enter} onChange={(e) => setEnter(e.target.checked)} /> {t.geofences.onEnter}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={exit} onChange={(e) => setExit(e.target.checked)} /> {t.geofences.onExit}</label>
      <button disabled={!center || ids.length === 0} className="w-full rounded-lg bg-brand py-2 text-sm font-bold text-white hover:bg-brand-strong disabled:opacity-40">{t.geofences.save}</button>
    </form>
  );
}
