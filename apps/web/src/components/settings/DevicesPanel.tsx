'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { Device, Vehicle } from '@/lib/types';
import { PlusIcon } from '../ui/icons';
import { AddDeviceDialog } from './AddDeviceDialog';

const select = 'rounded-lg bg-shell-2 px-2 py-1.5 text-[12px] text-ink ring-1 ring-line outline-none focus:ring-brand';

/** The devices screen: every tracker in a table, and one dialog to add another. */
export function DevicesPanel({ devices, vehicles, onChange }: { devices: Device[]; vehicles: Vehicle[]; onChange: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);

  async function assign(id: string, value: string) {
    await api(`/devices/${id}`, { method: 'PATCH', body: JSON.stringify({ vehicleId: value || null }) });
    onChange();
  }

  return (
    <section>
      <div className="mb-3 flex items-center gap-2">
        <h1 className="text-xl font-bold text-ink">{t.settings.devices}</h1>
        <span className="rounded-full bg-shell px-2 py-0.5 text-[11.5px] font-semibold text-ink-dim ring-1 ring-line">{devices.length}</span>
        <button type="button" onClick={() => setOpen(true)}
          className="ms-auto flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong">
          <PlusIcon className="size-4" />{t.settings.addDevice}
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-line bg-shell">
        <table className="w-full text-start text-[12.5px]">
          <thead className="bg-shell-2 text-[11.5px] text-ink-dim">
            <tr>
              <th className="px-3 py-2 text-start font-semibold">{t.settings.imei}</th>
              <th className="px-3 py-2 text-start font-semibold">{t.settings.model}</th>
              <th className="px-3 py-2 text-start font-semibold">{t.settings.vehicle}</th>
              <th className="px-3 py-2 text-start font-semibold">{t.settings.lastSeen}</th>
            </tr>
          </thead>
          <tbody>
            {devices.length === 0 && (
              <tr><td colSpan={4} className="px-3 py-8 text-center text-ink-dim">{t.settings.noDevices}</td></tr>
            )}
            {devices.map((d) => (
              <tr key={d.id} className="border-t border-line">
                <td className="px-3 py-2 font-mono text-ink" dir="ltr">{d.imei}</td>
                <td className="px-3 py-2 text-ink-dim">{d.model ?? '—'}</td>
                <td className="px-3 py-2">
                  <select className={select} value={d.vehicleId ?? ''} onChange={(e) => assign(d.id, e.target.value)}>
                    <option value="">{t.settings.unassigned}</option>
                    {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                </td>
                <td className="px-3 py-2 text-ink-dim">{d.lastSeenAt ? formatTime(d.lastSeenAt, t.dateLocale) : t.common.never}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <AddDeviceDialog open={open} onClose={() => setOpen(false)} vehicles={vehicles} onSaved={onChange} />
    </section>
  );
}
