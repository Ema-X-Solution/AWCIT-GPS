'use client';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import { useT } from '@/lib/i18n';
import { wsBase } from '@/lib/realtime';
import { Landmark, Road, Vehicle } from '@/lib/types';
import { statusesAt } from '@/lib/vehicle-status';
import { vehiclePopupHtml } from '@/components/map/vehicle-popup';

// Leaflet touches `window` at module scope, so the map loads in the browser only - the same way
// every other screen mounts it. Imported statically it broke server rendering of this page.
const MapView = dynamic(() => import('@/components/map/MapView'), { ssr: false });

/** What the public api sends for one vehicle: the dashboard card's rows, and nothing beside them. */
interface PublicVehicle {
  id: string; name: string; plate: string | null; lat: number | null; lon: number | null;
  speedKmh: number | null; heading: number | null; lastPositionAt: string | null;
  address: string | null; ignition: boolean | null; status?: string | null;
  satellites?: number | null; altitude?: number | null; stoppedSince?: string | null;
  batteryPct?: number | null;
  io?: Record<string, number | boolean | string> | null;
  driver?: { name: string } | null;
  device?: { model: string | null; protocol: string | null } | null;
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
 * What a share link opens: the vehicles the link covers, on the map, read-only, with the same card the
 * dashboard draws under it. No sign-in, and no other vehicle anywhere on the page.
 *
 * The page keeps itself current: it asks the api for a one-minute ticket, opens the live socket with
 * it, and asks again when the server closes the socket. A push carries only a vehicle of this share,
 * in the same shape the first read returned, so the marker and every row of the card move together.
 */
export default function SharePage() {
  const t = useT();
  const params = useParams<{ token: string }>();
  const token = params?.token ?? '';
  const [data, setData] = useState<PublicShare | null>(null);
  const [error, setError] = useState(false);
  /** The last push per vehicle, laid over what the first read returned. */
  const [live, setLive] = useState<Record<string, PublicVehicle>>({});
  /** Ticks once a second: the stop duration and the offline window are read from the clock. */
  const [now, setNow] = useState(() => Date.now());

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
        setNow(Date.now());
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

  // A card with a stop duration in it ticks in front of the reader, exactly as it does on the map.
  useEffect(() => {
    if (!data?.available) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [data?.available]);

  /** Every vehicle the link covers, with the last push laid over the first read. */
  const covered = useMemo<PublicVehicle[]>(() => {
    const rows = data?.vehicles ?? (data?.vehicle ? [data.vehicle] : []);
    return rows.map((v) => ({ ...v, ...(live[v.id] ?? {}) }));
  }, [data, live]);

  const vehicles = useMemo<Vehicle[]>(() => {
    const rows = covered.map((v) => ({
      id: v.id, name: v.name, plate: v.plate, lat: v.lat, lon: v.lon, speedKmh: v.speedKmh,
      heading: v.heading, lastPositionAt: v.lastPositionAt, address: v.address, ignition: v.ignition,
      satellites: v.satellites ?? null, altitude: v.altitude ?? null, stoppedSince: v.stoppedSince ?? null,
      batteryPct: v.batteryPct ?? null, io: v.io ?? null, driver: v.driver ?? null, device: v.device ?? null,
    } as unknown as Vehicle));
    // The public payload carries no status of its own to trust for long: it is worked out the same way
    // every other screen works it out, from the last position and the clock, so it turns offline on its
    // own and back to moving when a push brings a fresh position.
    return statusesAt(rows, now);
  }, [covered, now]);

  const single = covered.length === 1 ? covered[0] : null;
  const cardHtml = useMemo(() => {
    if (!single || !data?.available) return '';
    const vehicle = vehicles[0];
    if (!vehicle) return '';
    // The dashboard's own card, with its rows, order and icons; only the controls a signed-in operator
    // would use are left off, because this page writes nothing.
    return vehiclePopupHtml(vehicle, t.popup, {
      device: null,
      facts: {
        satellites: single.satellites ?? null,
        altitude: single.altitude ?? null,
        stoppedSince: single.stoppedSince ?? null,
      },
      now, expanded: true, readOnly: true,
      statusText: (t.status as Record<string, string>)[String(vehicle.status ?? '')],
    });
  }, [single, vehicles, data?.available, t, now]);

  // The map opens on the vehicle, not on the whole region: the same fit the dashboard does when it
  // lands on a car (maxZoom 15). The signal goes up once the first read has arrived.
  const [fitSignal, setFitSignal] = useState(0);
  useEffect(() => {
    if (!data?.available || covered.length === 0) return;
    // After the arrows are on the map, not before: the fit reads the markers, and a fit that runs
    // first would leave the page on the region-wide view it opened with.
    const timer = setTimeout(() => setFitSignal((n) => n + 1), 900);
    return () => clearTimeout(timer);
  }, [data?.available, covered.length]);

  return (
    <div className="flex h-dvh flex-col bg-shell">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <h1 className="text-[16px] font-bold text-ink">
          {covered.length > 1 ? `${covered.length} ${t.share.tabDevices}` : (covered[0]?.name ?? t.share.watchTitle)}
        </h1>
        {covered.length > 1 && <span className="text-[12.5px] text-ink-dim">{covered.map((v) => v.name).join(' · ')}</span>}
        <span className="rounded-full bg-shell-2 px-2.5 py-1 text-[11.5px] font-semibold text-ink-dim ring-1 ring-line">{t.share.readOnly}</span>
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
            fitSignal={fitSignal} poi={data?.landmarks ?? []} routes={data?.roads ?? []} />
        )}
      </main>
      {cardHtml && !error && (
        // The dashboard's vehicle card, under the map instead of floating over it: same rows, same
        // order, same labels, same icons - and every value in it comes from the same state the marker
        // does, so a push moves the card and the arrow together.
        <section className="border-t border-line bg-shell-2 px-3 py-3" data-share-card>
          <div className="mx-auto w-[322px] max-w-full overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-line">
            <div dangerouslySetInnerHTML={{ __html: cardHtml }} />
          </div>
        </section>
      )}
    </div>
  );
}
