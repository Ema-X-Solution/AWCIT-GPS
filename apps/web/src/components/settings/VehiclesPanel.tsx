'use client';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';

const input = 'rounded-lg bg-shell px-3 py-2 text-sm text-ink ring-1 ring-line outline-none focus:ring-brand';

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
      <h2 className="mb-3 font-bold text-ink">{t.settings.vehicles}</h2>
      {isAdmin && (
        <form onSubmit={add} className="mb-4 flex flex-wrap gap-2">
          <input className={input} placeholder={t.settings.name} required value={name} onChange={(e) => setName(e.target.value)} />
          <input className={input} placeholder={t.settings.plate} value={plate} onChange={(e) => setPlate(e.target.value)} />
          <input className={`${input} w-32`} type="number" min={10} max={250} placeholder={t.settings.limit} value={limit} onChange={(e) => setLimit(e.target.value)} />
          <button className="rounded-lg bg-brand px-4 py-2 text-sm font-bold text-white hover:bg-brand-strong">{t.settings.add}</button>
        </form>
      )}
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-shell">
        {vehicles.map((v) => (
          <li key={v.id} className="flex justify-between p-3 text-sm"><span className="text-ink">{v.name}</span><span className="text-ink-dim">{v.plate} · {v.speedLimitKmh} {t.vehicle.kmh}</span></li>
        ))}
      </ul>
    </section>
  );
}
