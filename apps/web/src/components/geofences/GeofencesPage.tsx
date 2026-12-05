'use client';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { Geofence, Vehicle } from '@/lib/types';
import { GeofenceForm } from './GeofenceForm';

const GeofenceMap = dynamic(() => import('./GeofenceMap'), { ssr: false });

export function GeofencesPage() {
  const t = useT();
  const [fences, setFences] = useState<Geofence[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [center, setCenter] = useState<{ lat: number; lon: number } | null>(null);
  const [radiusM, setRadiusM] = useState(500);
  const isAdmin = tokenRole() === 'admin';

  const load = useCallback(async () => setFences(await api<Geofence[]>('/geofences')), []);
  useEffect(() => { void load(); api<Vehicle[]>('/vehicles').then(setVehicles); }, [load]);

  async function remove(id: string) { await api(`/geofences/${id}`, { method: 'DELETE' }); await load(); }
  async function saved() { setCenter(null); await load(); }

  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="order-2 h-1/2 shrink-0 overflow-y-auto border-t border-navy-700 bg-navy-900 md:order-1 md:h-full md:w-80 md:border-e md:border-t-0">
        {isAdmin
          ? <GeofenceForm vehicles={vehicles} center={center} radiusM={radiusM} onRadius={setRadiusM} onSaved={saved} />
          : <p className="p-4 text-sm text-silver-dim">{t.geofences.adminOnly}</p>}
        <h2 className="px-3 pt-3 font-bold text-white">{t.geofences.title}</h2>
        {fences.length === 0 && <p className="p-4 text-sm text-silver-dim">{t.geofences.empty}</p>}
        <ul>
          {fences.map((f) => (
            <li key={f.id} className="flex items-center justify-between border-b border-navy-800 px-4 py-3 text-sm">
              <span><span className="text-white">{f.name}</span> <span className="text-xs text-silver-dim">{f.radiusM} {t.common.meter} · {f.vehicleIds.length} {t.geofences.vehicles}</span></span>
              {isAdmin && <button onClick={() => remove(f.id)} className="text-xs text-danger">{t.geofences.remove}</button>}
            </li>
          ))}
        </ul>
      </aside>
      <section className="order-1 min-h-0 flex-1 md:order-2">
        <GeofenceMap fences={fences} draft={center ? { ...center, radiusM } : null} onPick={(lat, lon) => isAdmin && setCenter({ lat, lon })} />
      </section>
    </div>
  );
}
