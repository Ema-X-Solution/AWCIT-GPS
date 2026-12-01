'use client';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { useVehicles } from '@/lib/use-vehicles';
import { t } from '@/lib/i18n';
import { VehicleCard } from '../vehicles/VehicleCard';
import { VehicleList } from '../vehicles/VehicleList';

// Leaflet touches `window`, so it only loads in the browser.
const MapView = dynamic(() => import('./MapView'), { ssr: false });

export function LiveMap() {
  const { vehicles, loading } = useVehicles();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = vehicles.find((v) => v.id === selectedId) ?? null;

  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="order-2 h-2/5 shrink-0 border-t border-navy-700 bg-navy-900 md:order-1 md:h-full md:w-80 md:border-e md:border-t-0">
        {loading ? <div className="p-6 text-sm text-silver-dim">{t.common.loading}</div>
          : <VehicleList vehicles={vehicles} selectedId={selectedId} onSelect={setSelectedId} />}
      </aside>
      <section className="relative order-1 min-h-0 flex-1 md:order-2">
        <MapView vehicles={vehicles} selectedId={selectedId} onSelect={setSelectedId} />
        {selected && (
          <div className="absolute top-3 end-3 z-[1000]">
            <VehicleCard vehicle={selected} onClose={() => setSelectedId(null)} />
          </div>
        )}
      </section>
    </div>
  );
}
