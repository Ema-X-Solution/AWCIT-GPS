'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { capacityState, deviceState, isFutureRejectionRecent } from '@/lib/device-state';
import { CapacityLine, DeviceStateBadge } from './DeviceStateBadge';
import { api } from '@/lib/api';
import { DeviceSeenBuffer, applyDeviceSeen, reconcileDevices } from '@/lib/device-updates';
import { useRealtime } from '@/lib/realtime';
import { tokenRole } from '@/lib/auth';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Device, ProtocolOption, Vehicle } from '@/lib/types';
import { useVehicles } from '@/lib/use-vehicles';
import { PlusIcon } from '../ui/icons';
import { Modal } from '../ui/Modal';
import { SkeletonBar, TableSkeleton } from '../ui/Skeleton';
import { MenuAction, RowMenu } from '../ui/RowMenu';
import { ActivationFlow } from './ActivationFlow';
import { DeviceDialog } from './DeviceDialog';

const select = 'rounded-lg bg-shell-2 px-2 py-1.5 text-[12px] text-ink ring-1 ring-line outline-none focus:ring-brand';

/** How many devices one page asks for. The route caps a page at 1000; this stays well inside it. */
const PAGE_SIZE = 100;

/** The devices screen: every tracker in one table, with edit and delete on each row. */
/**
 * The words for each state. Kept next to the table rather than inside the badge so the same badge can
 * be used on another screen with that screen's own wording.
 */
const STATE_LABELS: Record<ReturnType<typeof deviceState>, (t: ReturnType<typeof useT>) => string> = {
  preparing: (t) => t.activation.statePreparing,
  'link-retrying': (t) => t.activation.stateLinkRetrying,
  'linked-waiting': (t) => t.activation.stateLinkedWaiting,
  'connected-no-fix': (t) => t.activation.stateConnectedNoFix,
  'first-fix': (t) => t.activation.stateFirstFix,
  'future-time': (t) => t.activation.stateFutureTime,
};

export function DevicesPage() {
  const t = useT();
  const isAdmin = tokenRole() === 'admin';
  const [devices, setDevices] = useState<Device[]>([]);
  // The route answers a page, so the table needs to know which page it is on and how many rows there
  // are in total: without the total a full page is indistinguishable from the last one.
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [protocols, setProtocols] = useState<ProtocolOption[]>([]);
  const [loading, setLoading] = useState(true);
  // The account's device allowance as the server could read it: `limit` null means Traccar did not
  // answer, and the line says so instead of printing a zero nobody measured.
  const [capacity, setCapacity] = useState<{ used: number | null; limit: number | null }>({ used: null, limit: null });
  // The capacity is a measurement of its own: until it answers the line draws a bar, because neither
  // a zero nor a failure has been measured yet.
  const [capacityLoading, setCapacityLoading] = useState(true);
  const [dialog, setDialog] = useState<{ open: boolean; device: Device | null }>({ open: false, device: null });
  const [pending, setPending] = useState<Device | null>(null);
  // The activation flow replaces the table while it is open: registering a device is a task of its
  // own, and a modal over a list hides the catalog the operator needs to search.
  const [activating, setActivating] = useState(false);
  // A device that was registered and has not connected keeps a way back to its waiting state: the
  // phase is measured from its registration, so reopening does not restart the clock.
  const [resuming, setResuming] = useState<Device | null>(null);
  const [busy, setBusy] = useState(false);
  // Pushes that arrive before the list that explains them: a fetch can be in flight when a device
  // reports, and a delta for a row that is not drawn yet would otherwise be lost.
  const seenBuffer = useRef(new DeviceSeenBuffer());
  // The rows this page actually holds, for the "1–100 / 3,423" line.
  const firstRow = devices.length === 0 ? 0 : page * PAGE_SIZE + 1;
  const lastRow = page * PAGE_SIZE + devices.length;

  /**
   * The one path that reads the device list, shared by the first load and every refetch.
   *
   * Two requests can be in flight at once - the first load, and the refetch a reconnect triggers - and
   * they do not come back in the order they were sent. A response that started before a newer request
   * is discarded when it lands, so an answer built before a device was registered can never remove
   * that device, and an older "last contact" can never replace a newer one.
   */
  const requestId = useRef(0);
  const readDevices = useCallback(async () => {
    if (!isAdmin) return;
    const generation = ++requestId.current;
    try {
      const answer = await api<{ rows: Device[]; total: number; limit: number; offset: number }>(
        `/devices?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`,
      );
      // A newer request has started: its answer is the truth, and this one is stale by construction.
      if (generation !== requestId.current) return;
      // Only the updates for devices this response contains are applied; the rest stay buffered for
      // the response that will bring their row.
      const buffered = seenBuffer.current.take(answer.rows.map((d) => d.id));
      setTotal(answer.total);
      setDevices((rows) => applyDeviceSeen(reconcileDevices(rows, answer.rows), buffered));
    } catch { /* the socket will retry */ }
  }, [isAdmin, page]);

  const load = useCallback(async () => {
    setLoading(true);
    setCapacityLoading(true);
    try {
      // Read together, not one after another: the table used to wait for the fleet, the catalog and
      // the capacity before it asked for its own page, and the screen sat blank for seconds.
      await Promise.all([
        api<ProtocolOption[]>('/protocols').then(setProtocols).catch(() => setProtocols([])),
        // Separately on purpose: a capacity that cannot be read must not stop the table from
        // rendering, so its failure leaves the line at `unknown`.
        api<{ used: number; limit: number | null }>('/devices/capacity')
          .then((c) => setCapacity({ used: c.used, limit: c.limit }))
          .catch(() => setCapacity({ used: null, limit: null }))
          .finally(() => setCapacityLoading(false)),
        readDevices(),
      ]);
    } finally { setLoading(false); }
  }, [readDevices]);

  // The fleet comes from the page's shared copy; only the devices themselves are read here.
  const { vehicles: sharedVehicles } = useVehicles();
  useEffect(() => { setVehicles(sharedVehicles); }, [sharedVehicles]);

  useEffect(() => { void load(); }, [load]);

  // A device that reports updates its own row in place, and a reconnect refetches: pushes are deltas,
  // so whatever arrived while the socket was down has to be read back once.
  const refreshDevices = readDevices;
  useRealtime((m) => {
    if (m.type !== 'device') return;
    // Kept as well as applied: if the row is not on screen yet, the buffer carries the update to the
    // list that will contain it.
    seenBuffer.current.record(m.devices);
    setDevices((rows) => applyDeviceSeen(rows, m.devices));
  }, refreshDevices);

  async function remove() {
    if (!pending) return;
    setBusy(true);
    try {
      await api(`/devices/${pending.id}`, { method: 'DELETE' });
      setPending(null);
      await load();
    } finally { setBusy(false); }
  }

  async function assign(id: string, value: string) {
    await api(`/devices/${id}`, { method: 'PATCH', body: JSON.stringify({ vehicleId: value || null }) });
    await load();
  }

  const menu = (d: Device): MenuAction[] => [
    // Unlinking keeps the device and its history and only takes the vehicle off it, which is what an
    // operator wants when a tracker moves to another car.
    ...(d.vehicleId ? [{ key: 'unlink', label: t.settings.unlink, onSelect: () => void assign(d.id, '') }] : []),
    // The activation is unfinished until a valid fix arrives, not until the first record does: a
    // device that called but has no position yet is still an installation somebody has to finish.
    ...(d.hasValidFix ? [] : [{ key: 'resume', label: t.activation.resume, onSelect: () => { setResuming(d); setActivating(true); } }]),
    { key: 'edit', label: t.settings.edit, onSelect: () => setDialog({ open: true, device: d }) },
    { key: 'delete', label: t.settings.remove, onSelect: () => setPending(d) },
  ];

  return (
    <div className="mx-auto h-full max-w-5xl overflow-y-auto p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-ink">{t.settings.devices}</h1>
        {/* A count nobody has read yet is drawn as a bar, never as a zero. */}
        {loading
          ? <span className="grid h-[19px] place-items-center rounded-full bg-shell px-2 ring-1 ring-line" aria-hidden><SkeletonBar className="w-4" /></span>
          : <span className="rounded-full bg-shell px-2 py-0.5 text-[11.5px] font-semibold text-ink-dim ring-1 ring-line">{devices.length}</span>}
        {isAdmin && (
          <button type="button" data-testid="device-activate" onClick={() => setActivating(true)}
            className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-bold text-brand-ink ring-1 ring-line transition hover:bg-shell-2">
            {t.activation.title}
          </button>
        )}
        {isAdmin && (
          <button type="button" data-testid="device-add" onClick={() => setDialog({ open: true, device: null })}
            className="ms-auto flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong">
            <PlusIcon className="size-4" />{t.settings.addDevice}
          </button>
        )}
      </div>

      {activating && (
        <div className="mb-3">
          <ActivationFlow protocols={protocols} vehicles={vehicles} resumeDevice={resuming}
            onClose={() => { setActivating(false); setResuming(null); }}
            onRegistered={() => void load()} />
        </div>
      )}

      {isAdmin && (capacityLoading ? (
        <p className="py-1" aria-hidden><SkeletonBar className="w-40" /></p>
      ) : (
        <CapacityLine
          state={capacityState(capacity.used, capacity.limit)}
          used={capacity.used}
          limit={capacity.limit}
          text={
            capacity.limit === null
              ? t.activation.capacityUnknown
              : capacity.used !== null && capacity.used >= capacity.limit
                ? t.activation.capacityFull
                : t.activation.capacityUsed
          }
        />
      ))}

      {!isAdmin ? <p className="text-sm text-ink-dim">{t.settings.adminOnly}</p> : (
        <div className="overflow-x-auto rounded-xl border border-line bg-shell">
          <table className="w-full text-start text-[12.5px]">
            <thead className="bg-shell-2 text-[11.5px] text-ink-dim">
              <tr>
                <th className="px-2 py-2 text-start font-semibold">{t.settings.imei}</th>
                <th className="hidden px-2 py-2 text-start font-semibold sm:table-cell">{t.settings.model}</th>
                <th className="px-2 py-2 text-start font-semibold">{t.settings.vehicle}</th>
                <th className="px-2 py-2 text-start font-semibold">{t.settings.lastSeen}</th>
                <th className="px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading && <TableSkeleton columns={4} rows={4} />}
              {!loading && devices.length === 0 && (
                <tr><td colSpan={5} className="px-2 py-8 text-center text-ink-dim">{t.settings.noDevices}</td></tr>
              )}
              {devices.map((d) => {
                const state = deviceState({
                  route: d.route ?? null,
                  traccarDeviceId: d.traccarDeviceId ?? null,
                  linkAttemptedAt: d.linkAttemptedAt ?? null,
                  lastSeenAt: d.lastSeenAt,
                  hasValidFix: d.hasValidFix ?? false,
                  futureTimeRejected: isFutureRejectionRecent(d.futureRejectedAt),
                });
                return (
                <tr key={d.id} data-testid={`device-row-${d.imei}`} className="transition hover:bg-shell-2">
                  <td className="whitespace-nowrap px-2 py-2 font-mono text-[11px] text-ink sm:text-[12.5px]" dir="ltr">{d.imei}</td>
                  <td className="hidden px-2 py-2 text-ink-dim sm:table-cell"><span dir="ltr">{d.model ?? '—'}</span></td>
                  <td className="px-2 py-2">
                    <select className={select} value={d.vehicleId ?? ''} onChange={(e) => void assign(d.id, e.target.value)}>
                      <option value="">{t.settings.unassigned}</option>
                      {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                    </select>
                  </td>
                  <td className="whitespace-nowrap px-2 py-2 text-[11px] text-ink-dim sm:text-[12.5px]">
                    <DeviceStateBadge state={state} label={STATE_LABELS[state](t)} />
                  </td>
                  <td className="px-2 py-1.5">
                    <RowMenu label={t.settings.deviceMenu} soonLabel={t.nav.soon} items={menu(d)} className="ms-auto" />
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {isAdmin && !loading && total > 0 && (
        <div className="mt-2 flex items-center justify-between text-[12px] text-ink-dim">
          <span>{firstRow}–{lastRow} / {total}</span>
          <div className="flex gap-2">
            <button type="button" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="rounded-lg bg-shell-2 px-2 py-1 ring-1 ring-line transition hover:bg-shell-3 disabled:opacity-40">{t.common.previous}</button>
            <button type="button" disabled={lastRow >= total} onClick={() => setPage((p) => p + 1)}
              className="rounded-lg bg-shell-2 px-2 py-1 ring-1 ring-line transition hover:bg-shell-3 disabled:opacity-40">{t.common.next}</button>
          </div>
        </div>
      )}

      <DeviceDialog open={dialog.open} device={dialog.device} vehicles={vehicles} protocols={protocols}
        onClose={() => setDialog({ open: false, device: null })} onSaved={() => void load()} />

      <Modal open={Boolean(pending)} title={t.settings.deleteTitle} closeLabel={t.common.close} onClose={() => setPending(null)}>
        <p className="text-[13px] leading-6 text-ink-dim">{pending ? t.settings.deleteBody(pending.imei) : ''}</p>
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={() => setPending(null)}
            className="flex-1 rounded-lg bg-shell-2 py-2 text-[12.5px] font-semibold text-ink ring-1 ring-line transition hover:bg-shell-3">{t.common.cancel}</button>
          <button type="button" disabled={busy} onClick={() => void remove()}
            className="flex-1 rounded-lg bg-danger py-2 text-[12.5px] font-bold text-white transition hover:opacity-90 disabled:opacity-60">{t.settings.delete}</button>
        </div>
      </Modal>
    </div>
  );
}
