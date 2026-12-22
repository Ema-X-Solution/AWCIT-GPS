'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Device, PageSize, Vehicle } from '@/lib/types';
import { CommandDevice, CommandRow, statusColor } from '@/lib/commands';
import { ChevronIcon, SendIcon } from '@/components/ui/icons';
import { TablePagination } from '@/components/ui/TablePagination';
import { CommandDialog } from '@/components/commands/CommandDialog';

/**
 * «إرسال الأوامر», as the platform AWCIT compares with draws it: a page of its own, with no map under
 * it. The reference opens it from the rail as a full screen - the table needs the width, and the six
 * columns it shows do not fit in the map's list column.
 *
 * Two tabs, and only two. «الجدول» is the fleet as the operator sends to it: one row per device, with
 * the last command that device was given. «السجلات» is every command, newest first, with who sent it and
 * what the gateway answered. The reference's GPRS and SMS template tabs are not here: phase one has no
 * message gateway and no templates, and a tab that opens on nothing is worse than a tab that is absent.
 */
export function CommandsPage() {
  const t = useT();
  const c = t.commands;
  const [tab, setTab] = useState<'table' | 'log'>('table');
  const [devices, setDevices] = useState<CommandDevice[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [latest, setLatest] = useState<Record<string, CommandRow>>({});
  const [rows, setRows] = useState<CommandRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(20);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState(false);

  // The fleet, with the vehicle each device names. The vehicle is what says whether it is connected.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [list, cars] = await Promise.all([
          api<{ rows: Device[] }>('/devices?limit=200&offset=0'),
          api<Vehicle[]>('/vehicles'),
        ]);
        if (!alive) return;
        const carsById = new Map((cars ?? []).map((v) => [v.id, v]));
        setDevices((list.rows ?? []).map((d) => {
          const car = d.vehicleId ? carsById.get(d.vehicleId) : undefined;
          return { id: d.id, imei: d.imei, label: car ? `${car.name} · ${d.imei}` : d.imei, online: Boolean(car?.online) };
        }));
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, []);

  const loadLog = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const answer = await api<{ rows: CommandRow[]; total: number }>(`/commands?limit=${pageSize}&offset=${(page - 1) * pageSize}`);
      setRows(answer.rows ?? []);
      setTotal(answer.total ?? 0);
    } catch {
      setRows([]);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize]);

  useEffect(() => { void loadLog(); }, [loadLog]);

  // The table tab shows the last command each device was given. One page of the log is enough to fill
  // that column for the fleet this deployment has, and it costs no extra route.
  useEffect(() => {
    void (async () => {
      try {
        const answer = await api<{ rows: CommandRow[] }>('/commands?limit=200&offset=0');
        const map: Record<string, CommandRow> = {};
        for (const row of answer.rows ?? []) if (!map[row.deviceId]) map[row.deviceId] = row;
        setLatest(map);
      } catch { /* the table still lists the devices; the last-command column stays empty */ }
    })();
  }, [rows.length]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? devices.filter((d) => d.label.toLowerCase().includes(needle)) : devices;
  }, [devices, query]);

  const allShown = shown.length > 0 && shown.every((d) => picked.includes(d.id));
  const toggleAll = () => {
    if (allShown) setPicked((prev) => prev.filter((id) => !shown.some((d) => d.id === id)));
    else setPicked((prev) => Array.from(new Set([...prev, ...shown.map((d) => d.id)])));
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell" data-testid="commands-page">
      {/* The page's own header: back to the map, the icon and the name, as the reference's screen has. */}
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-3">
        <Link href="/" aria-label={c.backToMap} title={c.backToMap} data-testid="commands-back"
          className="grid size-8 place-items-center rounded-lg text-ink-dim hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className="size-4 rotate-180 rtl:rotate-0" />
        </Link>
        <span className="inline-flex text-brand"><SendIcon className="size-4" /></span>
        <h1 className="text-[15px] font-medium text-ink">{c.title}</h1>
      </div>

      {/* The two tabs, on the platform's own strip. */}
      <div className="flex h-[52px] shrink-0 items-stretch gap-1 border-b border-line px-3">
        {([['table', c.tabTable], ['log', c.tabLog]] as ['table' | 'log', string][]).map(([key, text]) => (
          <button key={key} type="button" onClick={() => setTab(key)} role="tab" aria-selected={tab === key}
            data-testid={`commands-tab-${key}`}
            className={`relative px-4 text-[13px] font-medium transition ${tab === key ? 'text-brand' : 'text-ink-dim hover:text-ink'}`}>
            {text}
            {tab === key && <span className="absolute inset-x-2 bottom-0 h-[3px] rounded-t bg-brand" />}
          </button>
        ))}
      </div>

      {/* The toolbar, in the reference's order: the search sits at the start, beside the tabs, and the
          two buttons that act on the table sit at the other end. Logical properties throughout, so the
          pair swaps sides with the language instead of being pinned to the left. */}
      <div className="flex flex-wrap items-center gap-2 px-3 pb-3 pt-3">
        <div className="relative flex items-center gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={c.search} aria-label={c.search}
            data-testid="commands-search"
            className="h-[34px] w-[250px] shrink-0 rounded-[10px] bg-shell-2 px-3 text-[12px] font-medium text-ink outline-none placeholder:text-muted max-sm:w-full" />
        </div>
        {tab === 'table' && (
          <div className="ms-auto flex items-center gap-2">
            <button type="button" onClick={toggleAll} data-testid="commands-select-all"
              className="h-[34px] rounded-lg border border-line px-3 text-[12px] font-medium text-ink-dim hover:bg-shell-2">
              {allShown ? c.clearAll : c.selectAll}
            </button>
            <button type="button" disabled={picked.length === 0} data-testid="commands-open-dialog"
              onClick={() => setDialog(true)}
              className="h-[34px] rounded-lg bg-[#0aa5ca] px-3 text-[12px] font-medium text-white transition hover:bg-[#0a94b8] disabled:opacity-50">
              {c.send}{picked.length > 0 ? ` (${picked.length})` : ''}
            </button>
          </div>
        )}
      </div>

      <div className="min-w-0 flex-1 overflow-auto">
        {failed && <p role="alert" className="px-3 py-2 text-[12px] text-[#DF1B41]">{t.common.error}</p>}
        {tab === 'table' ? (
          <table className="w-full border-collapse border-b border-line text-[12px] text-ink">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="h-[35px] w-[36px] border-y border-line bg-shell" />
                {[c.colDevice, c.colLink, c.colCommand, c.colStatus, c.colAttempts, c.colWhen].map((h) => (
                  <th key={h} className="h-[35px] whitespace-nowrap border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((device) => {
                const last = latest[device.id];
                return (
                  <tr key={device.id} className="h-[34px] hover:bg-shell-2" data-testid="commands-device-row">
                    <td className="px-2">
                      <input type="checkbox" checked={picked.includes(device.id)} aria-label={device.label}
                        data-testid="commands-device-check"
                        onChange={(e) => setPicked((prev) => e.target.checked ? [...prev, device.id] : prev.filter((id) => id !== device.id))}
                        className="size-[14px] rounded border-line" />
                    </td>
                    <td className="whitespace-nowrap px-2">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-[7px] shrink-0 rounded-full" style={{ background: device.online ? '#0E8A5F' : '#AAB3C0' }}
                          title={device.online ? c.online : c.offline} />
                        {device.label}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2 uppercase text-ink-dim">{c.gprs}</td>
                    <td className="whitespace-nowrap px-2 font-mono" dir="ltr">{last?.payload ?? '—'}</td>
                    <td className="whitespace-nowrap px-2 font-medium" style={{ color: last ? statusColor(last.status) : undefined }}>
                      {last ? c.status[last.status] : '—'}
                    </td>
                    <td className="whitespace-nowrap px-2 text-ink-dim">{last ? last.attempts : '—'}</td>
                    <td className="whitespace-nowrap px-2 text-ink-dim">{last ? new Date(last.createdAt).toLocaleString() : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full border-collapse border-b border-line text-[12px] text-ink">
            <thead className="sticky top-0 z-10">
              <tr>
                {[c.colDevice, c.colLink, c.colCommand, c.colStatus, c.colAttempts, c.colWhen, c.colWho].map((h) => (
                  <th key={h} className="h-[35px] whitespace-nowrap border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={7} className="px-3 py-3 text-[12px] text-ink-dim">{c.loading}</td></tr>
              )}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={7} className="px-3 py-3 text-[12px] text-ink-dim">{c.logEmpty}</td></tr>
              )}
              {rows.map((row) => (
                <tr key={row.id} className="h-[34px] hover:bg-shell-2" data-testid="commands-log-row">
                  <td className="whitespace-nowrap px-2">{row.vehicleName ?? row.imei}</td>
                  <td className="whitespace-nowrap px-2 uppercase text-ink-dim">{row.channel === 'gprs' ? c.gprs : row.channel}</td>
                  <td className="whitespace-nowrap px-2 font-mono" dir="ltr">{row.payload}</td>
                  <td className="whitespace-nowrap px-2 font-medium" style={{ color: statusColor(row.status) }}>{c.status[row.status] ?? row.status}</td>
                  <td className="whitespace-nowrap px-2 text-ink-dim">{row.attempts}</td>
                  <td className="whitespace-nowrap px-2 text-ink-dim">{new Date(row.createdAt).toLocaleString()}</td>
                  <td className="whitespace-nowrap px-2 text-ink-dim">{row.createdByEmail ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {tab === 'log' && (
        <TablePagination page={page} totalPages={totalPages} total={total} pageSize={pageSize}
          onPage={setPage} onPageSize={(size) => { setPageSize(size); setPage(1); }} />
      )}

      <CommandDialog open={dialog} devices={devices} selected={picked} onClose={() => setDialog(false)}
        onSent={() => { setDialog(false); setTab('log'); setPage(1); setPicked([]); void loadLog(); }} />
    </div>
  );
}
