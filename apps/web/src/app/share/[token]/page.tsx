'use client';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Landmark, Road, Vehicle } from '@/lib/types';
import { statusesAt } from '@/lib/vehicle-status';

// Leaflet touches `window` at module scope, so the map loads in the browser only - the same way
// every other screen mounts it. Imported statically it broke server rendering of this page.
const MapView = dynamic(() => import('@/components/map/MapView'), { ssr: false });

interface PublicShare {
  available: boolean;
  landmarks?: Landmark[];
  roads?: Road[];
  reason?: 'revoked' | 'expired';
  name?: string;
  expiresAt?: string | null;
  vehicles?: {
    id: string; name: string; plate: string | null; lat: number | null; lon: number | null;
    speedKmh: number | null; heading: number | null; lastPositionAt: string | null;
    address: string | null; ignition: boolean | null;
  }[];
  vehicle?: {
    id: string; name: string; plate: string | null; lat: number | null; lon: number | null;
    speedKmh: number | null; heading: number | null; lastPositionAt: string | null;
    address: string | null; ignition: boolean | null;
  };
}

/**
 * What a share link opens: one vehicle on the map, read-only, with nothing but its name and last
 * position. No sign-in, and no other vehicle anywhere on the page.
 */
export default function SharePage() {
  const t = useT();
  const params = useParams<{ token: string }>();
  const token = params?.token ?? '';
  const [data, setData] = useState<PublicShare | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/public/shares/${encodeURIComponent(token)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setData)
      .catch(() => setError(true));
  }, [token]);

  /** Every vehicle the link covers; the api sends the whole set. */
  const covered = data?.vehicles ?? (data?.vehicle ? [data.vehicle] : []);
  const vehicles = useMemo<Vehicle[]>(() => {
    // Only the fields the map draws are known here; the rest of the row never leaves the api.
    const rows = covered.map((v) => ({
      id: v.id, name: v.name, plate: v.plate, lat: v.lat, lon: v.lon, speedKmh: v.speedKmh,
      heading: v.heading, lastPositionAt: v.lastPositionAt, address: v.address, ignition: v.ignition,
    } as unknown as Vehicle));
    // The public payload carries no status, and the marker's colour is the status: without this the
    // arrow was drawn with an undefined fill, which a browser paints black. The status is worked out
    // the same way every other screen works it out, from the last position and the clock.
    return statusesAt(rows, Date.now());
  }, [covered]);

  return (
    <div className="flex h-dvh flex-col bg-shell">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <h1 className="text-[16px] font-bold text-ink">
          {covered.length > 1 ? `${covered.length} ${t.share.tabDevices}` : (covered[0]?.name ?? t.share.watchTitle)}
        </h1>
        {covered.length === 1 && covered[0]?.plate && <span className="text-[12.5px] text-ink-dim">{covered[0].plate}</span>}
        {covered.length > 1 && <span className="text-[12.5px] text-ink-dim">{covered.map((v) => v.name).join(' · ')}</span>}
        <span className="rounded-full bg-shell-2 px-2.5 py-1 text-[11.5px] font-semibold text-ink-dim ring-1 ring-line">{t.share.readOnly}</span>
        {data?.vehicle?.lastPositionAt && (
          <span className="ms-auto text-[12px] text-ink-dim">
            {t.share.lastSeen}: {formatTime(data.vehicle.lastPositionAt, t.dateLocale)}
          </span>
        )}
      </header>
      <main className="relative min-h-0 flex-1">
        {(error || (data && !data.available)) ? (
          <div className="grid h-full place-items-center p-6 text-center">
            <div className="max-w-sm space-y-2">
              <p className="text-[15px] font-bold text-ink">{t.share.unavailable}</p>
              <p className="text-[13px] text-ink-dim">
                {data?.reason === 'expired' ? t.share.expiredReason : t.share.revokedReason}
              </p>
            </div>
          </div>
        ) : (
          <MapView vehicles={vehicles} selectedId={data?.vehicle?.id ?? null} onSelect={() => undefined}
            poi={data?.landmarks ?? []} routes={data?.roads ?? []} />
        )}
      </main>
    </div>
  );
}
