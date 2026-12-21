'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useT } from '@/lib/i18n';
import { timeAgo } from '@/lib/format';
import { Vehicle } from '@/lib/types';
import { StatusDot } from '../../ui/StatusBadge';
import { tripsHref } from '../menu/vehicleMenuItems';
import { SensorsTab } from './SensorsTab';
import { MaintenanceTab } from './MaintenanceTab';
import { CamerasTab } from './CamerasTab';
import { ExpensesTab } from './ExpensesTab';
import { CloseIcon, EyeIcon } from '../../ui/icons';

/** The platform's nine tabs, in its own order and wording. */
const TABS = ['main', 'icons', 'advanced', 'sensors', 'maintenance', 'accuracy', 'tail', 'expenses', 'cameras'] as const;
type TabKey = typeof TABS[number];

/** The tabs whose data this screen holds. «الأيقونات» was the last one missing: its fields are on the vehicle. */
const BUILT: TabKey[] = ['main', 'icons', 'advanced', 'sensors', 'maintenance', 'accuracy', 'tail', 'expenses', 'cameras'];

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line/70 py-1.5 text-[12.5px] last:border-0">
      <span className="shrink-0 text-ink-dim">{label}</span>
      <span className="min-w-0 break-words text-end font-semibold text-ink">{value}</span>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-line bg-shell p-3">
      <h3 className="mb-1 text-[12px] font-bold text-ink">{title}</h3>
      {children}
    </section>
  );
}

/**
 * The device window: the platform's nine tabs over one vehicle. Four of them read the facts this
 * screen already holds; the rest wait for their screens, and say so instead of showing invented
 * numbers.
 */
export function VehicleWindow({ vehicle, onClose, onLocate, initialTab = 'main' }: { vehicle: Vehicle; onClose: () => void; onLocate?: () => void; initialTab?: TabKey }) {
  const t = useT();
  const [tab, setTab] = useState<TabKey>(initialTab);
  const dash = '—';
  const yesNo = (v: boolean | null | undefined) => (v === null || v === undefined ? dash : v ? t.window.yes : t.window.no);

  return (
    <div className="fixed inset-0 z-[1900] flex flex-col" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={`${vehicle.name} · ${t.window.title}`} onMouseDown={(e) => e.stopPropagation()}
        className="mx-auto mt-6 flex max-h-[calc(100dvh-3rem)] w-[1100px] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-2xl bg-shell shadow-2xl ring-1 ring-line">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-4">
          <h2 className="min-w-0 truncate text-[15px] font-bold text-ink">{vehicle.name}</h2>
          {/* The same dot the list row and the map paint, in the same colour and with the same word:
              a vehicle reads identically outside in the list and inside this window. */}
          <span className="shrink-0 text-[12px] text-ink-dim"><StatusDot status={vehicle.status} withLabel /></span>
          {vehicle.plate && <span className="shrink-0 rounded-md bg-shell-2 px-2 py-0.5 text-[11.5px] text-ink-dim">{vehicle.plate}</span>}
          {onLocate && (
            <button type="button" onClick={onLocate} title={t.widgets.showOnMap} aria-label={t.widgets.showOnMap}
              className="grid size-8 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-brand">
              <EyeIcon className="size-4" />
            </button>
          )}
          <button type="button" onClick={onClose} aria-label={t.common.close}
            className="ms-auto grid size-8 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-4" />
          </button>
        </header>

        {/* The platform's page tabs: six to a row, the last three wrapped onto a second row that starts
            on the inline-start edge, and a teal underline on the open one. No tab is ever outside the
            strip and the strip never scrolls sideways. */}
        <div className="shrink-0 border-b border-[rgb(221,227,232)] px-4">
          <div role="tablist" aria-label={t.window.title} className="grid grid-cols-6">
            {TABS.filter((key) => BUILT.includes(key)).map((key) => {
              const active = key === tab;
              return (
                <button key={key} role="tab" aria-selected={active} type="button" onClick={() => setTab(key)}
                  className={`relative h-[47px] min-w-0 px-2 text-[12px] font-medium transition ${
                    active ? 'bg-shell text-[rgb(28,180,217)]' : 'text-[rgb(107,116,133)] hover:text-ink'}`}>
                  <span className="block truncate">{t.window.tabs[key]}</span>
                  {active && <span aria-hidden className="absolute inset-x-0 bottom-0 h-[5px] rounded-t bg-[#0AA5CA]" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {tab === 'main' && (
            <div className="grid gap-3 md:grid-cols-2">
              <Panel title={t.window.identity}>
                <Row label={t.list.vehicleCol} value={vehicle.name} />
                <Row label={t.window.plate} value={vehicle.plate ?? dash} />
                <Row label={t.widgets.driver} value={vehicle.driver?.name ?? dash} />
                <Row label={t.window.group} value={vehicle.groupName ?? dash} />
                <Row label={t.widgets.state} value={<StatusDot status={vehicle.status} withLabel />} />
              </Panel>
              <Panel title={t.window.position}>
                <Row label={t.vehicle.address} value={vehicle.address ?? dash} />
                <Row label={t.vehicle.speed} value={`${Math.round(vehicle.speedKmh ?? 0)} ${t.vehicle.kmh}`} />
                <Row label={t.vehicle.lastUpdate} value={timeAgo(vehicle.lastPositionAt, t)} />
                <Row label={t.window.lastConnection} value={timeAgo(vehicle.lastSeenAt ?? null, t)} />
              </Panel>
            </div>
          )}

          {tab === 'icons' && (
            <div className="grid gap-3 md:grid-cols-2">
              <Panel title={t.window.tabs.icons}>
                <Row label={t.dialog.iconType}
                  value={vehicle.iconType === 'side' ? t.dialog.iconSide : vehicle.iconType === 'arrow' ? t.dialog.iconArrow : dash} />
                {([['iconColorMoving', t.dialog.colorMoving], ['iconColorStopped', t.dialog.colorStopped],
                   ['iconColorOffline', t.dialog.colorOffline], ['iconColorEngine', t.dialog.colorEngine],
                   ['iconColorBlocked', t.dialog.colorBlocked]] as const).map(([key, label]) => (
                  <Row key={key} label={label} value={
                    <span className="flex items-center justify-end gap-2">
                      <span className="size-3 rounded-full ring-1 ring-line" style={{ background: vehicle[key] || 'transparent' }} />
                      <span dir="ltr">{vehicle[key] ?? dash}</span>
                    </span>} />
                ))}
              </Panel>
            </div>
          )}

          {tab === 'advanced' && (
            <div className="grid gap-3 md:grid-cols-2">
              <Panel title={t.window.device}>
                <Row label={t.window.imei} value={vehicle.imei ?? dash} />
                <Row label={t.window.deviceEnabled} value={yesNo(vehicle.deviceEnabled)} />
                <Row label={t.window.installDate} value={vehicle.installDate ?? dash} />
                <Row label={t.window.type} value={vehicle.type ?? dash} />
              </Panel>
              <Panel title={t.window.sim}>
                <Row label={t.window.simActivated} value={vehicle.simActivatedAt ?? dash} />
                <Row label={t.window.simExpires} value={vehicle.simExpiresAt ?? dash} />
                <Row label={t.vehicle.limit} value={`${vehicle.speedLimitKmh} ${t.vehicle.kmh}`} />
                <Row label={t.window.registration} value={vehicle.registrationNo ?? dash} />
                <Row label={t.window.vin} value={vehicle.vin ?? dash} />
              </Panel>
            </div>
          )}

          {tab === 'sensors' && <SensorsTab vehicleId={vehicle.id} />}

          {tab === 'maintenance' && <MaintenanceTab vehicleId={vehicle.id} />}

          {tab === 'cameras' && <CamerasTab vehicleId={vehicle.id} />}

          {tab === 'expenses' && <ExpensesTab vehicleId={vehicle.id} />}

          {tab === 'accuracy' && (
            <div className="grid gap-3 md:grid-cols-2">
              <Panel title={t.window.detection}>
                <Row label={t.window.gpsCheck} value={yesNo(vehicle.gpsCheck)} />
                <Row label={t.window.detectMoveBy} value={vehicle.detectMoveBy ?? dash} />
                <Row label={t.window.detectSpeedBy} value={vehicle.detectSpeedBy ?? dash} />
                <Row label={t.window.minMoveSpeed} value={vehicle.minMoveSpeedKmh === undefined ? dash : `${vehicle.minMoveSpeedKmh} ${t.vehicle.kmh}`} />
              </Panel>
              <Panel title={t.window.fuel}>
                <Row label={t.window.fuelIncrease} value={vehicle.fuelIncreaseThreshold === undefined ? dash : String(vehicle.fuelIncreaseThreshold)} />
                <Row label={t.window.fuelTheft} value={vehicle.fuelTheftThreshold === undefined ? dash : String(vehicle.fuelTheftThreshold)} />
              </Panel>
            </div>
          )}

          {tab === 'tail' && (
            <div className="grid gap-3 md:grid-cols-2">
              <Panel title={t.window.trail}>
                <Row label={t.window.trailColor} value={vehicle.trailColor ?? dash} />
                <Row label={t.window.trailDistance} value={vehicle.trailDistanceKm === undefined ? dash : `${vehicle.trailDistanceKm} كم`} />
              </Panel>
              <Panel title={t.window.history}>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Link href={tripsHref(vehicle.id, 'today')} className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-shell-2">{t.menu.today}</Link>
                  <Link href={tripsHref(vehicle.id, 'yesterday')} className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-shell-2">{t.menu.yesterday}</Link>
                  <Link href={tripsHref(vehicle.id, 'hour')} className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-shell-2">{t.menu.lastHour}</Link>
                </div>
              </Panel>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
