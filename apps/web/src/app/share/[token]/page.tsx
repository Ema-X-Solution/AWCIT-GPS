'use client';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { wsBase } from '@/lib/realtime';
import { Landmark, Road, Vehicle } from '@/lib/types';
import { statusesAt } from '@/lib/vehicle-status';

// Leaflet touches `window` at module scope, so the map loads in the browser only - the same way
// every other screen mounts it. Imported statically it broke server rendering of this page.
const MapView = dynamic(() => import('@/components/map/MapView'), { ssr: false });

/** What the public api sends for one vehicle: the position the page draws, and nothing else. */
interface PublicVehicle {
  id: string; name: string; plate: string | null; lat: number | null; lon: number | null;
  speedKmh: number | null; heading: number | null; lastPositionAt: string | null;
  address: string | null; ignition: boolean | null;
}

interface PublicShare {
  available: boolean;
  landmarks?: Landmark[];
  roads?: Road[];
  reason?: 'revoked' | 'expired';
  name?: string;
  expiresAt?: string | null;
  vehicles?: PublicVehicle[];
  vehicle?: PublicVehicle;
}

/** How long to wait before asking again when the api will not hand out a ticket. */
const RETRY_NO_TICKET_MS = 5_000;
/** How long to wait after the socket drops: the server closes it when its one-minute ticket runs out. */
const RETRY_CLOSED_MS = 300;

/**
 * What a share link opens: the vehicles the link covers, on the map, read-only, with nothing but their
 * name, plate and last position. No sign-in, and no other vehicle anywhere on the page.
 *
 * The page keeps itself current: it asks the api for a one-minute ticket, opens the live socket with
 * it, and asks again when the server closes the socket. A push carries only a vehicle of this share,
 * and every field the page shows - the marker, the speed, the status, the address, the last update -
 * is read from the same state, so they move together with no refresh.
 */
export default function SharePage() {
  const t = useT();
  const params = useParams<{ token: string }>();
  const token = params?.token ?? '';
  const [data, setData] = useState<PublicShare | null>(null);
  const [error, setError] = useState(false);
  /** The last push per vehicle, laid over what the first read returned. */
  const [live, setLive] = useState<Record<string, PublicVehicle>>({});

  const readShare = () =>
    fetch(`/api/public/shares/${encodeURIComponent(token)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setData)
      .catch(() => setError(true));

  useEffect(() => {
    if (!token) return;
    void readShare();
    // `readShare` only closes over `token`, which this effect already depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!token || !data?.available) return;
    let stopped = false;
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const connect = async () => {
      let ticket: string | null = null;
      try {
        // POST: the ticket is a credential, and a credential does not go in a URL a proxy would log.
        const r = await fetch(`/api/public/shares/${encodeURIComponent(token)}/ws-ticket`, { method: 'POST' });
        if (r.ok) ticket = (await r.json()).ticket ?? null;
      } catch {
        ticket = null;
      }
      if (stopped) return;
      if (!ticket) {
        // No ticket means the link stopped being valid while the page was open. Read it again so the
        // page says so, instead of retrying a socket that will not open.
        retry = setTimeout(() => void readShare(), RETRY_NO_TICKET_MS);
        return;
      }
      const ws = new WebSocket(`${wsBase()}/ws?token=${encodeURIComponent(ticket)}`);
      socket = ws;
      ws.onmessage = (event) => {
        let message: { type?: string; vehicle?: PublicVehicle };
        try {
          message = JSON.parse(event.data) as { type?: string; vehicle?: PublicVehicle };
        } catch {
          return;
        }
        if (message.type !== 'vehicle' || !message.vehicle?.id) return;
        const patch = message.vehicle;
        setLive((prev) => ({ ...prev, [patch.id]: patch }));
      };
      ws.onclose = () => {
        if (stopped) return;
        // The ticket is spent; the next connection asks for a fresh one.
        retry = setTimeout(() => void connect(), RETRY_CLOSED_MS);
      };
      ws.onerror = () => ws.close();
    };

    void connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socket?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, data?.available]);

  /** Every vehicle the link covers, with the last push laid over the first read. */
  const covered = useMemo<PublicVehicle[]>(() => {
    const rows = data?.vehicles ?? (data?.vehicle ? [data.vehicle] : []);
    return rows.map((v) => ({ ...v, ...(live[v.id] ?? {}) }));
  }, [data, live]);

  const vehicles = useMemo<Vehicle[]>(() => {
    // Only the fields the map draws are known here; the rest of the row never leaves the api.
    const rows = covered.map((v) => ({
      id: v.id, name: v.name, plate: v.plate, lat: v.lat, lon: v.lon, speedKmh: v.speedKmh,
      heading: v.heading, lastPositionAt: v.lastPositionAt, address: v.address, ignition: v.ignition,
    } as unknown as Vehicle));
    // The public payload carries no status, and the marker's colour is the status: without this the
    // arrow was drawn with an undefined fill, which a browser paints black. The status is worked out
    // the same way every other screen works it out, from the last position and the clock - so it turns
    // offline on its own, and back to moving when a push brings a fresh position.
    return statusesAt(rows, Date.now());
  }, [covered]);

  const single = covered.length === 1 ? covered[0] : null;
  const statusText = single ? (t.status as Record<string, string>)[String(vehicles[0]?.status ?? '')] ?? '' : '';

  return (
    <div className="flex h-dvh flex-col bg-shell">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <h1 className="text-[16px] font-bold text-ink">
          {covered.length > 1 ? `${covered.length} ${t.share.tabDevices}` : (covered[0]?.name ?? t.share.watchTitle)}
        </h1>
        {single?.plate && <span className="text-[12.5px] text-ink-dim">{single.plate}</span>}
        {covered.length > 1 && <span className="text-[12.5px] text-ink-dim">{covered.map((v) => v.name).join(' · ')}</span>}
        <span className="rounded-full bg-shell-2 px-2.5 py-1 text-[11.5px] font-semibold text-ink-dim ring-1 ring-line">{t.share.readOnly}</span>
        {single?.lastPositionAt && (
          <span className="ms-auto text-[12px] text-ink-dim">
            {t.share.lastSeen}: {formatTime(single.lastPositionAt, t.dateLocale)}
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
          <MapView vehicles={vehicles} selectedId={single?.id ?? null} onSelect={() => undefined}
            poi={data?.landmarks ?? []} routes={data?.roads ?? []} />
        )}
      </main>
      {single && data?.available && !error && (
        // The card under the map. Every value here comes from the same state the marker does, so a push
        // that moves the vehicle also moves these numbers.
        <section className="grid grid-cols-2 gap-x-6 gap-y-2 border-t border-line px-4 py-3 text-[13px] sm:grid-cols-4">
          <div>
            <div className="text-[11.5px] text-ink-dim">{t.share.lastSeen}</div>
            <div className="font-semibold text-ink">
              {single.lastPositionAt ? formatTime(single.lastPositionAt, t.dateLocale) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11.5px] text-ink-dim">{t.vehicle.speed}</div>
            <div className="font-semibold text-ink">{Math.round(single.speedKmh ?? 0)} {t.vehicle.kmh}</div>
          </div>
          <div>
            <div className="text-[11.5px] text-ink-dim">{t.status.moving ? t.status.moving : 'Status'}</div>
            <div className="font-semibold text-ink">{statusText || String(vehicles[0]?.status ?? '')}</div>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <div className="text-[11.5px] text-ink-dim">{t.vehicle.address}</div>
            <div className="truncate font-semibold text-ink" title={single.address ?? ''}>{single.address ?? '—'}</div>
          </div>
        </section>
      )}
    </div>
  );
}
