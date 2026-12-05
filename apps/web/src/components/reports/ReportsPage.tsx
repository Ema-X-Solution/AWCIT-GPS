'use client';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { dailySummary, dayKey, DaySummary, ReportTrip, Stop, stopsFor, toCsv, tripMinutes } from '@/lib/reports';
import { dayRange, km } from '@/lib/trip-format';
import { Trip, Vehicle } from '@/lib/types';

type Tab = 'trips' | 'stops' | 'summary';
const TABS: Tab[] = ['trips', 'stops', 'summary'];
const field = 'rounded-lg border border-navy-700 bg-navy-950 px-3 py-2 text-sm outline-none focus:border-electric';
/** Sortable local time, "2026-12-02 01:30": reads the same on screen and in Excel. */
const stamp = (isoTime: string) => new Date(isoTime).toLocaleString('sv-SE').slice(0, 16);
const iso = (d: Date) => d.toLocaleDateString('sv-SE');
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 24 * 3600 * 1000));
const th = 'whitespace-nowrap px-3 py-2 text-start text-xs font-semibold text-silver-dim';
const td = 'whitespace-nowrap px-3 py-2.5 text-sm text-white';

/** Trips, stops and a daily summary for one vehicle or all, with CSV export. Built from the trips endpoint. */
export function ReportsPage() {
  const t = useT();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [vehicleId, setVehicleId] = useState('all');
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(iso(new Date()));
  const [tab, setTab] = useState<Tab>('summary');
  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => { api<Vehicle[]>('/vehicles').then(setVehicles); }, []);

  useEffect(() => {
    if (vehicles.length === 0) return;
    let cancelled = false;
    setLoading(true);
    const range = `from=${dayRange(from).from}&to=${dayRange(to).to}`;
    const wanted = vehicleId === 'all' ? vehicles : vehicles.filter((v) => v.id === vehicleId);
    Promise.all(wanted.map((v) => api<Trip[]>(`/vehicles/${v.id}/trips?${range}`)))
      .then((lists) => { if (!cancelled) setTrips(lists.flat()); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [vehicles, vehicleId, from, to]);

  const name = (id: string) => vehicles.find((v) => v.id === id)?.name ?? '';
  const stops: Stop[] = useMemo(() => {
    const byVehicle = new Map<string, ReportTrip[]>();
    for (const tr of trips) byVehicle.set(tr.vehicleId, [...(byVehicle.get(tr.vehicleId) ?? []), tr]);
    return [...byVehicle.values()].flatMap((list) => stopsFor(list)).filter((s) => dayKey(s.startedAt) >= from && dayKey(s.startedAt) <= to)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, [trips, from, to]);
  const summary: DaySummary[] = useMemo(() => dailySummary(trips, stops), [trips, stops]);
  const sortedTrips = useMemo(() => [...trips].sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [trips]);

  const r = t.reports;
  const table = {
    trips: {
      head: [r.vehicle, r.startTime, r.endTime, r.duration, r.distance, r.maxSpeed],
      rows: sortedTrips.map((x) => [name(x.vehicleId), stamp(x.startedAt), x.endedAt ? stamp(x.endedAt) : r.open, tripMinutes(x), km(x.distanceM), Math.round(x.maxSpeedKmh)]),
    },
    stops: {
      head: [r.vehicle, r.startTime, r.endTime, r.duration, r.location],
      rows: stops.map((s) => [name(s.vehicleId), stamp(s.startedAt), s.endedAt ? stamp(s.endedAt) : r.open, s.minutes, `${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}`]),
    },
    summary: {
      head: [r.day, r.vehicle, r.trips, r.distance, r.maxSpeed, r.drive, r.stop],
      rows: summary.map((d) => [d.day, name(d.vehicleId), d.trips, km(d.distanceM), Math.round(d.maxSpeedKmh), d.driveMinutes, d.stopMinutes]),
    },
  }[tab];

  function exportCsv() {
    const blob = new Blob([toCsv(table.head, table.rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `awcit-${tab}-${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 border-b border-navy-700 bg-navy-900 p-4">
        <h1 className="text-lg font-bold text-white">{r.title}</h1>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-silver-dim">{r.vehicle}
            <select className={field} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
              <option value="all">{r.allVehicles}</option>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-silver-dim">{r.from}
            <input className={field} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-silver-dim">{r.to}
            <input className={field} type="date" value={to} min={from} max={iso(new Date())} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button onClick={exportCsv} disabled={table.rows.length === 0} className="rounded-lg bg-electric px-4 py-2 text-sm font-bold text-white hover:bg-electric-600 disabled:opacity-40 md:ms-auto">{r.export}</button>
        </div>
        <div className="flex gap-1 text-sm">
          {TABS.map((k) => (
            <button key={k} onClick={() => setTab(k)} className={`rounded-lg px-4 py-1.5 ${tab === k ? 'bg-electric text-white' : 'bg-navy-800 hover:bg-navy-700'}`}>{r.tabs[k]}</button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? <p className="p-6 text-sm text-silver-dim">{t.common.loading}</p>
          : table.rows.length === 0 ? <p className="p-10 text-center text-sm text-silver-dim">{r.empty}</p>
          : (
            <table className="w-full min-w-max border-collapse">
              <thead className="sticky top-0 bg-navy-900"><tr>{table.head.map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-navy-800">
                {table.rows.map((row, i) => <tr key={i} className="hover:bg-navy-900">{row.map((c, j) => <td key={j} className={td}>{c}</td>)}</tr>)}
              </tbody>
            </table>
          )}
        <p className="p-3 text-xs text-silver-dim">{r.limitNote}</p>
      </div>
    </div>
  );
}
