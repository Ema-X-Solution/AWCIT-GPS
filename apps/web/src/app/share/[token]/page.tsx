'use client';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import MapView from '@/components/map/MapView';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';

interface PublicShare {
  available: boolean;
  reason?: 'revoked' | 'expired';
  name?: string;
  expiresAt?: string | null;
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

  const vehicles = useMemo<Vehicle[]>(() => {
    const v = data?.vehicle;
    if (!v) return [];
    // Only the fields the map draws are known here; the rest of the row never leaves the api.
    return [{
      id: v.id, name: v.name, plate: v.plate, lat: v.lat, lon: v.lon, speedKmh: v.speedKmh,
      heading: v.heading, lastPositionAt: v.lastPositionAt, address: v.address, ignition: v.ignition,
    } as unknown as Vehicle];
  }, [data]);

  return (
    <div className="flex h-dvh flex-col bg-shell">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <h1 className="text-[16px] font-bold text-ink">{data?.vehicle?.name ?? t.share.watchTitle}</h1>
        {data?.vehicle?.plate && <span className="text-[12.5px] text-ink-dim">{data.vehicle.plate}</span>}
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
          <MapView vehicles={vehicles} selectedId={data?.vehicle?.id ?? null} onSelect={() => undefined} />
        )}
      </main>
    </div>
  );
}
