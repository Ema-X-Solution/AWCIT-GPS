'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { Device, Vehicle } from '@/lib/types';
import { CommandDevice, CommandRow, statusColor } from '@/lib/commands';
import { T, paletteVars } from '@/components/reports/injaz-ui';
import { Check } from '@/components/reports/injaz-ui';
import { ChevronIcon, SendIcon } from '@/components/ui/icons';
import { CommandDialog } from './CommandDialog';

/**
 * «إرسال الأوامر», drawn the way the platform AWCIT compares with draws it: the map's own list column
 * turns into it, so the map keeps its place and only the column changes.
 *
 * Two tabs, and only two: «الجدول» picks the devices a command goes to, «السجلات» is what was sent and
 * what became of it. The reference's GPRS and SMS template tabs are not here - phase one has no message
 * gateway and no templates, and a tab that opens on nothing is worse than a tab that is not there.
 */
export function CommandsPanel() {
  const t = useT();
  const c = t.commands;
  const { theme } = useTheme();
  const router = useRouter();
  const [tab, setTab] = useState<'table' | 'log'>('table');
  const [devices, setDevices] = useState<CommandDevice[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [log, setLog] = useState<CommandRow[]>([]);
  const [logLoading, setLogLoading] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [loadError, setLoadError] = useState(false);

  // The devices the fleet holds, with the vehicle each one names, in one pass.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [list, cars] = await Promise.all([
          api<{ rows: Device[] }>('/devices?limit=200&offset=0'),
          api<Vehicle[]>('/vehicles'),
        ]);
        if (!alive) return;
        // The vehicle names the device in the list, and the vehicle is also what says whether it is
        // connected: the api computes that per vehicle, and the device row does not carry it.
        const carsById = new Map((cars ?? []).map((v) => [v.id, v]));
        setDevices((list.rows ?? []).map((d) => {
          const car = d.vehicleId ? carsById.get(d.vehicleId) : undefined;
          return { id: d.id, imei: d.imei, label: car ? `${car.name} · ${d.imei}` : d.imei, online: Boolean(car?.online) };
        }));
      } catch {
        if (alive) setLoadError(true);
      }
    })();
    return () => { alive = false; };
  }, []);

  const loadLog = useMemo(() => async () => {
    setLogLoading(true);
    try {
      const answer = await api<{ rows: CommandRow[] }>('/commands?limit=100');
      setLog(answer.rows ?? []);
    } catch {
      setLog([]);
    } finally {
      setLogLoading(false);
    }
  }, []);

  // The log is read when its tab is opened, and again after a send.
  useEffect(() => { if (tab === 'log') void loadLog(); }, [tab, loadLog]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? devices.filter((d) => d.label.toLowerCase().includes(needle)) : devices;
  }, [devices, query]);

  const allShown = shown.length > 0 && shown.every((d) => picked.includes(d.id));
  const toggleAll = () => {
    if (allShown) setPicked((prev) => prev.filter((id) => !shown.some((d) => d.id === id)));
    else setPicked((prev) => Array.from(new Set([...prev, ...shown.map((d) => d.id)])));
  };

  return (
    <div data-testid="commands-panel" style={{ ...paletteVars(theme), display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: T.white, fontFamily: T.font }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 56, flexShrink: 0, paddingInline: 12, borderBottom: `1px solid ${T.line}` }}>
        <button type="button" onClick={() => router.back()} aria-label={c.back} title={c.back} data-testid="commands-back"
          style={{ display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: 8, color: T.dim }}>
          <ChevronIcon className="size-4 rotate-180 rtl:rotate-0" />
        </button>
        <span style={{ display: 'inline-flex', color: T.accent }}><SendIcon className="size-4" /></span>
        <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 500, color: T.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.title}</span>
      </div>

      {/* The reference's two tabs, on its own 40px row. */}
      <div role="tablist" style={{ display: 'flex', gap: 4, flexShrink: 0, paddingInline: 12, borderBottom: `1px solid ${T.line}` }}>
        {(['table', 'log'] as const).map((key) => (
          <button key={key} role="tab" aria-selected={tab === key} data-testid={`commands-tab-${key}`}
            onClick={() => setTab(key)}
            style={{
              height: 40, paddingInline: 10, fontSize: 12.5, fontWeight: tab === key ? 600 : 400,
              color: tab === key ? T.accent : T.dim,
              borderBottom: `2px solid ${tab === key ? T.accent : 'transparent'}`,
            }}>
            {key === 'table' ? c.tabTable : c.tabLog}
          </button>
        ))}
      </div>

      {tab === 'table' ? (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, padding: '10px 12px 8px' }}>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={c.search}
              data-testid="commands-search"
              style={{ flex: 1, height: 32, borderRadius: 8, paddingInline: 10, fontSize: 12, border: `1px solid ${T.line}`, background: T.field, color: T.ink, outline: 'none' }} />
            <button type="button" onClick={toggleAll} data-testid="commands-select-all"
              style={{ height: 32, paddingInline: 10, borderRadius: 8, fontSize: 11.5, border: `1px solid ${T.line}`, background: T.white, color: T.dim, whiteSpace: 'nowrap' }}>
              {allShown ? c.clearAll : c.selectAll}
            </button>
          </div>

          <div style={{ minHeight: 0, flex: 1, overflowY: 'auto', paddingInline: 12 }}>
            {loadError && <p role="alert" style={{ fontSize: 12, color: '#DF1B41', paddingBlock: 8 }}>{t.common.error}</p>}
            {!loadError && devices.length === 0 && <p style={{ fontSize: 12, color: T.dim, paddingBlock: 12 }}>{c.noDevices}</p>}
            {shown.map((device) => (
              <div key={device.id} data-testid="commands-device-row"
                style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 38, borderBottom: `1px solid ${T.line}` }}>
                <Check checked={picked.includes(device.id)}
                  onChange={(next) => setPicked((prev) => next ? [...prev, device.id] : prev.filter((id) => id !== device.id))} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: T.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{device.label}</span>
                <span style={{ width: 7, height: 7, borderRadius: 999, background: device.online ? '#0E8A5F' : '#AAB3C0', flexShrink: 0 }}
                  title={device.online ? c.online : c.offline} />
              </div>
            ))}
          </div>

          <div style={{ flexShrink: 0, padding: 12, borderTop: `1px solid ${T.line}` }}>
            <button type="button" disabled={picked.length === 0} data-testid="commands-open-dialog"
              onClick={() => setDialog(true)}
              style={{ height: 34, width: '100%', borderRadius: 8, background: T.accent, color: '#fff', fontSize: 13, fontWeight: 600, opacity: picked.length === 0 ? 0.55 : 1 }}>
              {c.send}
            </button>
          </div>
        </>
      ) : (
        // A table that never clips: the column is 340px, so the six fields the reference has do not fit
        // side by side. The link and the attempts travel inside the device and status cells as a second
        // line instead of two more columns, the sender truncates rather than pushing the date out, and the
        // whole thing still scrolls sideways if a translation is longer than the room it has.
        <div style={{ minHeight: 0, flex: 1, overflow: 'auto', paddingInline: 12 }} data-testid="commands-log">
          {logLoading && <p style={{ fontSize: 12, color: T.dim, paddingBlock: 12 }}>{c.loading}</p>}
          {!logLoading && log.length === 0 && <p style={{ fontSize: 12, color: T.dim, paddingBlock: 12 }}>{c.logEmpty}</p>}
          {log.length > 0 && (
            <table style={{ width: '100%', minWidth: 300, borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: 11.5 }}>
              <colgroup>
                <col style={{ width: '30%' }} /><col style={{ width: '23%' }} /><col style={{ width: '17%' }} />
                <col style={{ width: '17%' }} /><col style={{ width: '13%' }} />
              </colgroup>
              <thead>
                <tr style={{ color: T.dim }}>
                  {[c.colDevice, c.colCommand, c.colStatus, c.colWhen, c.colWho].map((h) => (
                    <th key={h} style={{ ...headCell, textAlign: 'start' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {log.map((row) => (
                  <tr key={row.id} data-testid="commands-log-row">
                    <td style={cell}>
                      <span style={ellipsis} title={row.vehicleName ?? row.imei}>{row.vehicleName ?? row.imei}</span>
                      {/* The link is GPRS on every row in this phase, so it rides under the device instead
                          of taking a column of its own; the attempts go with the status for the same reason. */}
                      <span style={subCell}>{row.channel === 'gprs' ? c.gprs : row.channel}</span>
                    </td>
                    <td style={cell}>
                      <span style={{ ...ellipsis, fontFamily: 'monospace', direction: 'ltr', textAlign: 'end' }} title={row.payload}>{row.payload}</span>
                    </td>
                    <td style={cell}>
                      <span style={{ ...ellipsis, color: statusColor(row.status), fontWeight: 600 }}>{c.status[row.status] ?? row.status}</span>
                      <span style={subCell}>{c.colAttempts}: {row.attempts}</span>
                    </td>
                    <td style={cell}>
                      <span style={ellipsis}>{new Date(row.createdAt).toLocaleDateString()}</span>
                      <span style={subCell}>{new Date(row.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </td>
                    <td style={cell}>
                      <span style={ellipsis} title={row.createdByEmail ?? ''}>{row.createdByEmail ?? '—'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      <CommandDialog open={dialog} devices={devices} selected={picked} onClose={() => setDialog(false)}
        onSent={() => { setDialog(false); setTab('log'); }} />
    </div>
  );
}

const headCell = { padding: '8px 5px', fontWeight: 500, whiteSpace: 'nowrap', borderBottom: '1px solid var(--rp-line)' } as const;
const cell = { padding: '7px 5px', color: 'var(--rp-ink)', borderBottom: '1px solid var(--rp-line)', verticalAlign: 'top' } as const;
/** A cell's first line: one line, cut with an ellipsis rather than widening the table past the panel. */
const ellipsis = { display: 'block', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;
/** The quiet second line: the link under the device, the attempts under the status, the time under the date. */
const subCell = { display: 'block', marginTop: 1, fontSize: 9.5, color: 'var(--rp-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;
