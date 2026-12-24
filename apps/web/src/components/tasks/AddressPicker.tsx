'use client';
import L from 'leaflet';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { LinesSkeleton } from '@/components/ui/Skeleton';
import { Modal } from '@/components/ui/Modal';
import { PinIcon, SearchIcon } from '@/components/ui/icons';
import { addMapLayer, DEFAULT_MAP_LAYER, SAUDI_BOUNDS } from '@/components/map/layers';

interface Props {
  open: boolean;
  /** The point the field already holds, so reopening the picker starts where the task is. */
  point: { lat: number; lon: number } | null;
  onApply: (result: { address: string; lat: number; lon: number }) => void;
  onClose: () => void;
}

interface Candidate { address: string; lat: number; lon: number }

/** The map's own key, read from the api the way the map layers read it. */
let esriKey: Promise<string> | undefined;
function key(): Promise<string> {
  return (esriKey ??= fetch('/api/map/config')
    .then((r) => (r.ok ? r.json() : { esriKey: '' }))
    .then((j) => String((j as { esriKey?: string }).esriKey ?? ''))
    .catch(() => ''));
}

/**
 * The address the map returns, from the same Esri key the basemap already uses: the geocoding
 * service answers a typed line with candidates, and a tap on the map takes the point itself.
 *
 * When the key is absent or the service answers nothing, the search simply reports no result and the
 * operator picks the point and types the address by hand - no second provider is involved.
 */
async function searchAddress(text: string): Promise<Candidate[]> {
  const token = await key();
  if (!token) return [];
  const url = `https://geocode-api.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&singleLine=${encodeURIComponent(text)}&maxLocations=6&outFields=*&token=${encodeURIComponent(token)}`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const body = (await res.json()) as { candidates?: { address?: string; location?: { x: number; y: number } }[] };
  return (body.candidates ?? [])
    .filter((c) => c.location)
    .map((c) => ({ address: c.address ?? '', lat: c.location!.y, lon: c.location!.x }));
}

/** «العنوان»: the platform's own map picker, a search box over a map and تطبيق / إغلاق under it. */
export function AddressPicker({ open, point, onApply, onClose }: Props) {
  const t = useT();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | undefined>(undefined);
  const marker = useRef<L.Marker | undefined>(undefined);
  const [text, setText] = useState('');
  const [results, setResults] = useState<Candidate[]>([]);
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPicked(point ? { ...point, address: '' } : null);
    setResults([]);
    setText('');
  }, [open, point]);

  useEffect(() => {
    if (!open || !el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, maxZoom: 22, attributionControl: false });
    addMapLayer(m, DEFAULT_MAP_LAYER);
    L.control.zoom({ position: 'topright' }).addTo(m);
    const centre = L.latLngBounds(SAUDI_BOUNDS).getCenter();
    const start: [number, number] = point ? [point.lat, point.lon] : [centre.lat, centre.lng];
    m.setView(start, point ? 15 : 5);
    m.on('click', (e: L.LeafletMouseEvent) => {
      setPicked({ address: '', lat: e.latlng.lat, lon: e.latlng.lng });
    });
    map.current = m;
    return () => { m.remove(); map.current = undefined; };
    // The map is built once per opening; the point it starts on is read there and then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const m = map.current;
    if (!m || !open) return;
    if (!picked) { marker.current?.remove(); marker.current = undefined; return; }
    if (marker.current) marker.current.setLatLng([picked.lat, picked.lon]);
    else {
      marker.current = L.marker([picked.lat, picked.lon], {
        icon: L.divIcon({ className: '', html: '<span style="display:block;width:18px;height:18px;border-radius:50%;background:#0aa5ca;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
      }).addTo(m);
    }
    m.setView([picked.lat, picked.lon], Math.max(m.getZoom(), 14));
  }, [picked, open]);

  async function find() {
    const q = text.trim();
    if (!q) return;
    setBusy(true);
    try { setResults(await searchAddress(q)); } finally { setBusy(false); }
  }

  function apply() {
    if (!picked) return;
    onApply({ address: picked.address || text.trim(), lat: picked.lat, lon: picked.lon });
    onClose();
  }

  return (
    <Modal open={open} title={t.tasks.addressTitle} onClose={onClose} closeLabel={t.tasks.close} frame="form"
      width="max-w-[760px]" headerIcon={<PinIcon className="size-4 text-brand" />}>
      <div className="px-4 pb-4">
        <form onSubmit={(e) => { e.preventDefault(); void find(); }} className="relative mb-3">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t.tasks.addressSearch} aria-label={t.tasks.addressSearch}
            className="h-[34px] w-full rounded-[10px] border border-line bg-shell ps-3 pe-9 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand" />
          <button type="submit" aria-label={t.tasks.addressSearch}
            className="absolute end-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center text-ink-dim hover:text-brand">
            <SearchIcon className="size-4" />
          </button>
        </form>
        {results.length > 0 && (
          <ul className="mb-2 max-h-[120px] overflow-y-auto rounded-[8px] border border-line">
            {results.map((r) => (
              <li key={`${r.lat},${r.lon},${r.address}`}>
                <button type="button" onClick={() => { setPicked(r); setResults([]); }}
                  className="flex h-[32px] w-full items-center px-3 text-start text-[12px] text-ink hover:bg-shell-2">{r.address}</button>
              </li>
            ))}
          </ul>
        )}
        {busy && <LinesSkeleton lines={2} className="mb-2" />}
        <div ref={el} className="h-[300px] w-full overflow-hidden rounded-[10px] border border-line" data-testid="address-map" />
        <div className="mt-3 flex items-center justify-end gap-2">
          <button type="button" onClick={apply} disabled={!picked} data-testid="address-apply"
            className="h-[34px] min-w-[64px] rounded-[8px] bg-[#0aa5ca] px-4 text-[12px] font-medium text-white transition hover:bg-[#0a94b8] disabled:opacity-60">
            {t.tasks.addressApply}
          </button>
          <button type="button" onClick={onClose}
            className="h-[34px] min-w-[64px] rounded-[8px] border border-[#0aa5ca] px-4 text-[12px] font-medium text-[#0aa5ca] transition hover:bg-[#e8f7fb]">
            {t.tasks.close}
          </button>
        </div>
      </div>
    </Modal>
  );
}
