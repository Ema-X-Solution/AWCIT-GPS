'use client';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';

const input = 'rounded-lg border border-navy-700 bg-navy-950 px-3 py-2 text-sm outline-none focus:border-electric';

export function VehiclesPanel({ vehicles, isAdmin, onChange }: { vehicles: Vehicle[]; isAdmin: boolean; onChange: () => void }) {
  const t = useT();
  const [name, setName] = useState('');
  const [plate, setPlate] = useState('');
  const [limit, setLimit] = useState('100');

  async function add(e: FormEvent) {
    e.preventDefault();
    await api('/vehicles', { method: 'POST', body: JSON.stringify({ name, plate: plate || undefined, speedLimitKmh: Number(limit) }) });
    setName(''); setPlate(''); onChange();
  }

  return (
    <section>
      <h2 className="mb-3 font-bold text-white">{t.settings.vehicles}</h2>
      {isAdmin && (
        <form onSubmit={add} className="mb-4 flex flex-wrap gap-2">
          <input className={input} placeholder={t.settings.name} required value={name} onChange={(e) => setName(e.target.value)} />
          <input className={input} placeholder={t.settings.plate} value={plate} onChange={(e) => setPlate(e.target.value)} />
          <input className={`${input} w-32`} type="number" min={10} max={250} placeholder={t.settings.limit} value={limit} onChange={(e) => setLimit(e.target.value)} />
          <button className="rounded-lg bg-electric px-4 py-2 text-sm font-bold text-white hover:bg-electric-600">{t.settings.add}</button>
        </form>
      )}
      <ul className="divide-y divide-navy-800 rounded-xl border border-navy-800 bg-navy-900">
        {vehicles.map((v) => (
          <li key={v.id} className="flex justify-between p-3 text-sm"><span className="text-white">{v.name}</span><span className="text-silver-dim">{v.plate} · {v.speedLimitKmh} {t.vehicle.kmh}</span></li>
        ))}
      </ul>
    </section>
  );
}
