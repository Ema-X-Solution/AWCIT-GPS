'use client';
import dynamic from 'next/dynamic';
import type L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useTrail } from '@/lib/use-trail';
import { useVehicles } from '@/lib/use-vehicles';
import { useT } from '@/lib/i18n';
import { Geofence } from '@/lib/types';
import { FitIcon, FullscreenIcon, PlusIcon, MinusIcon, ListIcon, ChevronIcon } from '../ui/icons';
import { VehicleCard } from '../vehicles/VehicleCard';
import { VehicleList } from '../vehicles/VehicleList';
import { LayerToggle, MAP_TOOL_BUTTON } from './LayerToggle';
import { DEFAULT_MAP_LAYER, MapLayer } from './layers';

// Leaflet touches `window`, so it only loads in the browser.
const MapView = dynamic(() => import('./MapView'), { ssr: false });

const floating = 'border border-navy-700 bg-navy-900/95 shadow-xl backdrop-blur';
const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;

/** Full-screen map with a floating, collapsible vehicle list, tool buttons and a detail panel. */
export function LiveMap() {
  const t = useT();
  const { vehicles, loading } = useVehicles();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(true);
  const [layer, setLayer] = useState<MapLayer>(DEFAULT_MAP_LAYER);
  const [fitSignal, setFitSignal] = useState(0);
  const [fences, setFences] = useState<Geofence[]>([]);
  const mapRef = useRef<L.Map | null>(null);
  const selected = vehicles.find((v) => v.id === selectedId) ?? null;
  const trail = useTrail(selected);

  useEffect(() => { api<Geofence[]>('/geofences').then(setFences).catch(() => undefined); }, []);
  useEffect(() => { if (isPhone()) setListOpen(false); }, []);

  function select(id: string) {
    setSelectedId(id);
    if (isPhone()) setListOpen(false); // the detail panel takes the bottom of a phone screen
  }
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
  }

  return (
    <div className="relative h-full overflow-hidden">
      <MapView vehicles={vehicles} selectedId={selectedId} onSelect={select} layer={layer} onReady={(m) => { mapRef.current = m; }} fitSignal={fitSignal} fences={fences} trail={trail} />

      {listOpen ? (
        <aside className={`absolute inset-x-0 bottom-0 z-[1000] flex h-[45%] flex-col overflow-hidden rounded-t-2xl ${floating} md:inset-x-auto md:bottom-3 md:top-3 md:h-auto md:w-80 md:rounded-2xl md:start-3`}>
          <div className="flex items-center justify-between border-b border-navy-700 px-4 py-2.5">
            <h2 className="font-bold text-white">{t.list.title} <span className="text-sm font-normal text-silver-dim">({vehicles.length})</span></h2>
            <button onClick={() => setListOpen(false)} className="grid size-8 place-items-center rounded-lg text-silver-dim hover:bg-navy-800 hover:text-silver" title={t.map.hideList} aria-label={t.map.hideList}>
              <ChevronIcon />
            </button>
          </div>
          <div className="min-h-0 flex-1">
            {loading ? <div className="p-6 text-sm text-silver-dim">{t.common.loading}</div>
              : <VehicleList vehicles={vehicles} selectedId={selectedId} onSelect={select} />}
          </div>
        </aside>
      ) : (
        <button onClick={() => setListOpen(true)} title={t.map.showList} aria-label={t.map.showList}
          className={`absolute z-[1000] bottom-3 start-3 md:bottom-auto md:top-3 flex h-10 items-center gap-2 rounded-lg px-3 text-sm text-white ${floating} hover:bg-navy-800`}>
          <ListIcon />{t.list.title}
        </button>
      )}

      <div className="absolute end-3 top-3 z-[1000] flex flex-col gap-2">
        <button className={MAP_TOOL_BUTTON} title={t.map.zoomIn} aria-label={t.map.zoomIn} onClick={() => mapRef.current?.zoomIn()}><PlusIcon /></button>
        <button className={MAP_TOOL_BUTTON} title={t.map.zoomOut} aria-label={t.map.zoomOut} onClick={() => mapRef.current?.zoomOut()}><MinusIcon /></button>
        <button className={MAP_TOOL_BUTTON} title={t.map.fitAll} aria-label={t.map.fitAll} onClick={() => setFitSignal((n) => n + 1)}><FitIcon /></button>
        <LayerToggle layer={layer} onChange={setLayer} />
        <button className={`${MAP_TOOL_BUTTON} hidden md:grid`} title={t.map.fullscreen} aria-label={t.map.fullscreen} onClick={fullscreen}><FullscreenIcon /></button>
      </div>

      {selected && (
        <div className={`absolute inset-x-3 bottom-3 z-[1001] ${listOpen ? 'md:start-[21rem]' : ''}`}>
          <VehicleCard vehicle={selected} onClose={() => setSelectedId(null)} />
        </div>
      )}
    </div>
  );
}
