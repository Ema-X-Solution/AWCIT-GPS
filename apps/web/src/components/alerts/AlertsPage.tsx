'use client';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { formatTime } from '@/lib/format';
import {
  eventAltitude, eventTitle, typeLabel, type AlertEventRow, type AlertEventsPage, type AlertRule,
} from '@/lib/alerts';
import type { Geofence, Vehicle } from '@/lib/types';
import { notify } from '@/components/ui/toast';
import type { MenuAction } from '@/components/ui/RowMenu';
import { GearIcon } from '@/components/ui/icons';
import { WidgetsDialog, WIDGETS_INITIAL, type WidgetsState } from '@/components/vehicles/WidgetsDialog';
import { AlertsPanel } from './AlertsPanel';
import { AlertsTablePage } from './AlertsTablePage';
import { AlertRulesPage } from './AlertRulesPage';
import { AlertRuleDialog, type DeviceChoice, type DriverChoice, type ZoneChoice } from './AlertRuleDialog';
import type { AlertMoment } from './AlertMomentLayer';

// Leaflet touches `window`, so the pin only loads in the browser.
const AlertMomentLayer = dynamic(() => import('./AlertMomentLayer').then((m) => m.AlertMomentLayer), { ssr: false });

type View = 'map' | 'table' | 'rules';

/**
 * «التنبيهات», laid out the way the platform lays it out: the map fills the screen and the events
 * panel floats over it, the ☰ swaps the map for the events table, the 🔔 opens the rules list, and
 * the + opens the rule form. All three screens read the same events and the same rules, so a change
 * on one is a change on the others.
 *
 * There is no read state and no badge, because the screen we mirror has neither.
 */
export function AlertsPage() {
  const t = useT();
  const isAdmin = tokenRole() === 'admin';
  const [view, setView] = useState<View>('map');
  const [events, setEvents] = useState<AlertEventRow[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<AlertEventRow | null>(null);
  const [folded, setFolded] = useState(false);
  const [loading, setLoading] = useState(false);
  // A failed read is a failure the panel shows and can retry, never an empty list.
  const [failed, setFailed] = useState(false);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [zones, setZones] = useState<Geofence[]>([]);
  const [drivers, setDrivers] = useState<DriverChoice[]>([]);
  const [landmarks, setLandmarks] = useState<ZoneChoice[]>([]);
  const [form, setForm] = useState<{ open: boolean; rule: AlertRule | null }>({ open: false, rule: null });
  const [rulesVersion, setRulesVersion] = useState(0);
  // The panel column's gear opens the same widget-apps chooser the vehicle strip's gear opens; the
  // dialog and its state type are the vehicle screen's, imported rather than copied.
  const [widgets, setWidgets] = useState<WidgetsState>(WIDGETS_INITIAL);
  const [widgetsOpen, setWidgetsOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    api<WidgetsState>('/preferences/widgets')
      .then((saved) => { if (alive) setWidgets({ ...WIDGETS_INITIAL, ...saved }); })
      .catch(() => {
        try {
          const raw = window.localStorage.getItem('awcit.widgets');
          if (raw && alive) setWidgets({ ...WIDGETS_INITIAL, ...(JSON.parse(raw) as Partial<WidgetsState>) });
        } catch { /* a browser with no storage keeps the defaults */ }
      });
    return () => { alive = false; };
  }, []);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<AlertEventsPage>('/alerts/events?pageSize=20&sort=occurredAt&dir=desc');
      setEvents(data.rows);
      setFailed(false);
    } catch {
      setEvents([]);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadEvents(); }, [loadEvents, rulesVersion]);

  // The rail's «التنبيهات» row, clicked while this screen is already open, brings it back to the
  // default view: the map and the panel, with nothing selected and no dialog left open.
  useEffect(() => {
    const reset = () => { setView('map'); setSelected(null); setForm({ open: false, rule: null }); };
    window.addEventListener('awcit:nav-reset', reset);
    return () => window.removeEventListener('awcit:nav-reset', reset);
  }, []);

  // The lists the form needs, from the screens that own them. A failure here leaves the form with an
  // empty list rather than an empty dialog.
  useEffect(() => {
    api<Vehicle[]>('/vehicles').then(setVehicles).catch(() => setVehicles([]));
    api<Geofence[]>('/geofences').then(setZones).catch(() => setZones([]));
    api<{ rows: DriverChoice[] }>('/drivers').then((data) => setDrivers(data.rows)).catch(() => setDrivers([]));
    // «المعالم المهمة» live behind the map controller's own endpoint, which the landmarks screen uses.
    api<{ id: string; name: string }[]>('/landmarks').then(setLandmarks).catch(() => setLandmarks([]));
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return events;
    return events.filter((e) =>
      eventTitle(t, e).toLowerCase().includes(q)
      || e.vehicle.name.toLowerCase().includes(q)
      || typeLabel(t, e.type).toLowerCase().includes(q));
  }, [events, query, t]);

  const devices = useMemo<DeviceChoice[]>(
    () => vehicles.map((v) => ({ id: v.id, name: v.name, groupId: v.groupId ?? null, groupName: v.groupName ?? null })),
    [vehicles],
  );

  /** The popup over the map: address, the preview link, the coordinates, altitude, speed and time. */
  const moment = useMemo<AlertMoment | null>(() => {
    if (!selected || selected.lat == null || selected.lon == null) return null;
    const address = typeof selected.data?.address === 'string' ? selected.data.address : '';
    const altitude = eventAltitude(selected);
    const rows: [string, string][] = [
      [t.alerts.panel.address, address || '—'],
      [t.alerts.panel.latitude, selected.lat.toFixed(6)],
      [t.alerts.panel.longitude, selected.lon.toFixed(6)],
      [t.alerts.panel.altitude, altitude == null ? '—' : `${Math.round(altitude)} ${t.common.meter}`],
      [t.alerts.panel.speed, selected.speedKmh == null ? '—' : `${Math.round(selected.speedKmh)}`],
      [t.alerts.panel.time, formatTime(selected.occurredAt, t.dateLocale)],
    ];
    const body = rows.map(([label, value]) =>
      `<div style="display:flex;justify-content:space-between;gap:8px;padding:2px 0"><span style="color:#6b7485">${label}</span><span dir="ltr">${value}</span></div>`).join('');
    // «معاينة» opens the history screen on that vehicle around that moment: five minutes either side,
    // which is the window the history screen's own from/to fields take.
    const at = new Date(selected.occurredAt).getTime();
    const from = new Date(at - 5 * 60_000).toISOString();
    const to = new Date(at + 5 * 60_000).toISOString();
    const preview = `<a href="/history?device=${selected.vehicle.id}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}" style="display:inline-block;margin-top:6px;color:#0aa5ca">${t.alerts.panel.preview}</a>`;
    const title = `<div style="font-weight:600;margin-bottom:4px">${eventTitle(t, selected)}</div>`;
    return { id: selected.id, lat: selected.lat, lon: selected.lon, html: `${title}${body}${preview}` };
  }, [selected, t]);

  const menuFor = (event: AlertEventRow): MenuAction[] => [
    { key: 'show', label: t.alerts.panel.preview, icon: 'edit', onSelect: () => { setView('map'); setSelected(event); } },
  ];

  if (view === 'table') {
    return (
      <AlertsTablePage vehicles={vehicles} onBack={() => setView('map')}
        onShow={(event) => { setView('map'); setSelected(event); }} />
    );
  }

  // The rule form is mounted by the view that can open it, not only by the map. The rules list opens
  // it too - «إضافة قاعدة» and the row's «تعديل» - and while this element lived in the map's return
  // alone, both buttons set the state and nothing drew the dialog.
  const ruleForm = (
    <AlertRuleDialog open={form.open} rule={form.rule} devices={devices}
      zones={zones.map((z) => ({ id: z.id, name: z.name }))} drivers={drivers} pois={landmarks}
      onClose={() => setForm({ open: false, rule: null })}
      onSaved={(message) => { setForm({ open: false, rule: null }); notify.success(message); setRulesVersion((v) => v + 1); }} />
  );

  if (view === 'rules') {
    return (
      <>
        <AlertRulesPage vehicles={vehicles} onBack={() => setView('map')}
          onAdd={() => setForm({ open: true, rule: null })}
          onEdit={(rule) => setForm({ open: true, rule })}
          onChanged={() => setRulesVersion((v) => v + 1)} />
        {ruleForm}
      </>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* The pin of the event that is open, on the shell's own map: the fleet, the tiles and the
          centre are the ones the vehicles screen left, not a map of this screen's own. */}
      <AlertMomentLayer moment={moment} />

      {/* The panel floats over the map, inset from the rail on the start edge, the way the platform
          hangs it under the map's own controls. */}
      <div className="pointer-events-none absolute inset-y-0 start-3 top-3 z-[1100] flex max-h-[calc(100%-1.5rem)] flex-col">
        <AlertsPanel events={shown} query={query} onQuery={setQuery} selectedId={selected?.id ?? null}
          onSelect={(event) => setSelected(event)} failed={failed} onRetry={() => { void loadEvents(); }} onAdd={isAdmin ? () => setForm({ open: true, rule: null }) : undefined}
          onTable={() => setView('table')} onRules={() => setView('rules')} menuFor={menuFor}
          folded={folded} onFold={setFolded} loading={loading} />
        {/* The panel column's foot, where the platform keeps its gear: the widget-apps chooser. */}
        <button type="button" onClick={() => setWidgetsOpen(true)} aria-label={t.widgets.apps} title={t.widgets.apps}
          className="pointer-events-auto mt-auto grid size-[23px] shrink-0 place-items-center rounded-[6px] text-ink-dim transition hover:bg-shell-2 hover:text-ink">
          <GearIcon className="size-[23px]" />
        </button>
      </div>

      {ruleForm}

      <WidgetsDialog open={widgetsOpen} value={widgets}
        onSave={(next) => {
          setWidgets(next);
          try { window.localStorage.setItem('awcit.widgets', JSON.stringify(next)); } catch { /* nothing to do */ }
          api<WidgetsState>('/preferences/widgets', { method: 'PUT', body: JSON.stringify(next) })
            .then((saved) => setWidgets({ ...WIDGETS_INITIAL, ...saved }))
            .catch(() => {});
          setWidgetsOpen(false);
        }}
        onClose={() => setWidgetsOpen(false)} />
    </div>
  );
}
