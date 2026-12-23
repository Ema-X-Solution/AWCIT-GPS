'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { Device, PageSize, Vehicle } from '@/lib/types';
import { useTheme } from '@/lib/theme';
import { CommandDevice, CommandRow, statusColor } from '@/lib/commands';
import { paletteVars } from '@/components/reports/injaz-ui';
import { CheckIcon, ChevronIcon, InfoIcon, SearchIcon } from '@/components/ui/icons';
import { TablePagination } from '@/components/ui/TablePagination';
import { CommandDialog } from '@/components/commands/CommandDialog';
import { TemplatesTab } from '@/components/commands/TemplatesTab';
import { ReplyDetailsDialog, ReplyDetails } from '@/components/commands/ReplyDetailsDialog';

/** The columns the header offers, in the reference's order, and which of them it sorts by. */
type ColumnKey = 'device' | 'link' | 'command' | 'status' | 'reply' | 'attempts' | 'when' | 'who';
type SortKey = 'link' | 'command' | 'status' | 'attempts' | 'when';

const TABLE_COLUMNS: ColumnKey[] = ['device', 'link', 'command', 'status', 'attempts', 'when'];
const LOG_COLUMNS: ColumnKey[] = ['device', 'link', 'command', 'status', 'reply', 'attempts', 'when', 'who'];
/** The five the reference draws arrows on. The device and the sender are not ordered by. */
const SORTABLE: SortKey[] = ['link', 'command', 'status', 'attempts', 'when'];

/**
 * «إرسال الأوامر», as the platform AWCIT compares with draws it: a page of its own, with no map under
 * it. The reference opens it from the rail as a full screen - the table needs the width, and the six
 * columns it shows do not fit in the map's list column.
 *
 * Two tabs, and only two. «الجدول» is the fleet as the operator sends to it: one row per device, with
 * the last command that device was given. «السجلات» is every command, newest first, with who sent it and
 * what the gateway answered, ordered by the header the operator clicked. The reference's GPRS and SMS
 * template tabs are not here: phase one has no message gateway and no templates, and a tab that opens on
 * nothing is worse than a tab that is absent.
 */
export function CommandsPage() {
  const t = useT();
  const c = t.commands;
  const { theme } = useTheme();
  const [tab, setTab] = useState<'table' | 'log' | 'templates'>('table');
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
  // The header's own state: the column it orders by, and the columns the gear has switched off.
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'when', dir: 'desc' });
  const [hidden, setHidden] = useState<ColumnKey[]>([]);
  const [gear, setGear] = useState(false);
  // The answer whose dialog is open, if any. Held by value: the row it came from may be reloaded.
  const [reply, setReply] = useState<ReplyDetails | null>(null);
  const gearBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!gear) return;
    const onDown = (e: MouseEvent) => { if (!gearBox.current?.contains(e.target as Node)) setGear(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [gear]);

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

  // The log is ordered by the server, not by the page: a page sorted on its own would be a lie about
  // the rows it does not hold.
  const loadLog = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const answer = await api<{ rows: CommandRow[]; total: number }>(
        `/commands?limit=${pageSize}&offset=${(page - 1) * pageSize}&sort=${sort.key}&dir=${sort.dir}`,
      );
      setRows(answer.rows ?? []);
      setTotal(answer.total ?? 0);
    } catch {
      setRows([]);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, sort.key, sort.dir]);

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
    const filtered = needle ? devices.filter((d) => d.label.toLowerCase().includes(needle)) : devices;
    // The fleet tab is small enough to order here; the order follows the same header, read through each
    // device's last command, and a device that was never sent to stays at the end whatever the direction.
    const value = (id: string): string | number | null => {
      const last = latest[id];
      if (!last) return null;
      if (sort.key === 'when') return new Date(last.createdAt).getTime();
      if (sort.key === 'attempts') return last.attempts;
      if (sort.key === 'status') return last.status;
      if (sort.key === 'command') return last.payload;
      return last.channel;
    };
    return [...filtered].sort((a, b) => {
      const av = value(a.id); const bv = value(b.id);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      const order = av < bv ? -1 : av > bv ? 1 : 0;
      return sort.dir === 'asc' ? order : -order;
    });
  }, [devices, query, latest, sort.key, sort.dir]);

  const allShown = shown.length > 0 && shown.every((d) => picked.includes(d.id));
  const toggleAll = () => {
    if (allShown) setPicked((prev) => prev.filter((id) => !shown.some((d) => d.id === id)));
    else setPicked((prev) => Array.from(new Set([...prev, ...shown.map((d) => d.id)])));
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const columns = (tab === 'table' ? TABLE_COLUMNS : LOG_COLUMNS).filter((key) => !hidden.includes(key));
  const label = (key: ColumnKey) => ({
    device: c.colDevice, link: c.colLink, command: c.colCommand, status: c.colStatus,
    reply: c.colReply, attempts: c.colAttempts, when: c.colWhen, who: c.colWho,
  }[key]);

  /** A header click: the same column flips, a new one starts at the direction that reads first. */
  const order = (key: SortKey) => setSort((prev) => prev.key === key
    ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: key === 'when' ? 'desc' : 'asc' });

  return (
    // The palette the dialog is drawn from: ModalShell and the fields read --rp-* variables, and a page
    // that does not set them draws a dialog with no surface of its own.
    <div className="flex h-full min-h-0 flex-col bg-shell" style={paletteVars(theme)} data-testid="commands-page">
      {/* The page's own header: back to the map, the icon and the name, as the reference's screen has. */}
      <div className="flex h-[49px] shrink-0 items-center gap-1 border-b border-line px-3">
        <Link href="/" aria-label={c.backToMap} title={c.backToMap} data-testid="commands-back"
          className="grid size-7 place-items-center rounded text-ink-dim hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className="size-[15px] rotate-180 rtl:rotate-0" />
        </Link>
        <h1 className="text-[14px] font-medium text-ink">{c.title}</h1>
      </div>

      {/* The two tabs, on the platform's own strip. */}
      <div className="flex h-12 shrink-0 items-stretch bg-shell-2">
        {([['table', c.tabTable], ['log', c.tabLog], ['templates', c.tabTemplates]] as ['table' | 'log' | 'templates', string][]).map(([key, text]) => (
          <button key={key} type="button" onClick={() => setTab(key)} role="tab" aria-selected={tab === key}
            data-testid={`commands-tab-${key}`}
            className={`relative flex h-12 min-w-[169px] items-center justify-center border-y border-line px-4 text-[12px] font-medium transition ${
              tab === key ? 'bg-shell text-[#1CB4D9]' : 'text-[#6B7485] hover:text-ink'}`}>
            {text}
            {tab === key && <span className="absolute inset-x-0 bottom-0 h-[5px] bg-[#0aa5ca]" />}
          </button>
        ))}
      </div>

      {tab === 'templates' ? (
        // The templates tab draws its own toolbar and its own footer, the way the reference's does.
        <TemplatesTab devices={devices} />
      ) : (
      <>
      {/* The toolbar, in the reference's order: the search sits at the start, beside the tabs, and the
          two buttons that act on the table sit at the other end. Logical properties throughout, so the
          pair swaps sides with the language instead of being pinned to the left. */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-3">
        <div className="relative h-[32px] w-[250px] shrink-0 max-sm:w-full">
          <SearchIcon className="pointer-events-none absolute end-2 top-1/2 size-3 -translate-y-1/2 text-muted" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={c.search} aria-label={c.search}
            data-testid="commands-search"
            className="h-[32px] w-full rounded-[20px] border border-line bg-shell-2 ps-3 pe-8 text-[12px] font-medium text-ink outline-none placeholder:text-muted" />
        </div>
        {tab === 'table' && (
          <div className="ms-auto flex items-center gap-2">
            <button type="button" onClick={toggleAll} data-testid="commands-select-all"
              className="h-[34px] rounded-lg border border-[#0aa5ca] bg-shell px-[18px] text-[14px] font-medium text-[#0aa5ca] hover:bg-shell-2">
              {allShown ? c.clearAll : c.selectAll}
            </button>
            <button type="button" disabled={picked.length === 0} data-testid="commands-open-dialog"
              onClick={() => setDialog(true)}
              className="h-[34px] rounded-lg border border-[#0aa5ca] bg-[#0aa5ca] px-[18px] text-[14px] font-medium text-white transition hover:bg-[#0a94b8] disabled:opacity-50">
              {c.send}{picked.length > 0 ? ` (${picked.length})` : ''}
            </button>
          </div>
        )}
      </div>

      <div className="relative min-w-0 flex-1 overflow-auto">
        {failed && <p role="alert" className="px-3 py-2 text-[12px] text-[#DF1B41]">{t.common.error}</p>}
        <table className="w-full border-collapse border-b border-line text-[12px] text-ink">
          <thead className="sticky top-0 z-10">
            <tr>
              {tab === 'table' && <th className="h-[35px] w-9 border-b border-line bg-shell" />}
              {columns.map((key, index) => {
                // The reply is what the device said, not a field the server orders by.
                const sortable = key !== 'device' && key !== 'who' && key !== 'reply';
                const active = sortable && sort.key === key;
                return (
                  <th key={key} className={`h-[35px] whitespace-nowrap border-b border-line bg-shell py-2 text-start text-[12px] font-medium ${index === 0 ? 'ps-4 pe-1' : 'ps-1 pe-1'}`}>
                    {sortable ? (
                      <button type="button" onClick={() => order(key as SortKey)} data-testid={`commands-sort-${key}`}
                        aria-label={`${label(key)} ${c.sortColumn}`}
                        className={`inline-flex items-center gap-1 ${active ? 'text-brand' : 'text-ink'}`}>
                        {/* The reference puts its order mark at the start of the cell, ahead of the label. */}
                        <span className="inline-flex flex-col leading-none text-[8px]">
                          <span style={{ opacity: active && sort.dir === 'asc' ? 1 : 0.35 }}>▲</span>
                          <span style={{ opacity: active && sort.dir === 'desc' ? 1 : 0.35, marginTop: -2 }}>▼</span>
                        </span>
                        {label(key)}
                      </button>
                    ) : label(key)}
                  </th>
                );
              })}
              {/* The gear at the end of the header, which is where the reference keeps it. */}
              <th className="h-[35px] w-9 border-b border-line bg-shell px-3">
                <div ref={gearBox} className="relative">
                  <button type="button" onClick={() => setGear((g) => !g)} aria-label={c.columns} title={c.columns}
                    aria-expanded={gear} data-testid="commands-columns"
                    className="grid size-6 place-items-center rounded text-ink-dim hover:bg-shell-2 hover:text-ink">
                    <svg viewBox="0 0 24 24" className="size-[13px]" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <circle cx="12" cy="12" r="3" />
                      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.5-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 4.6 2 2 0 1 1 14 4.6a1.7 1.7 0 0 0 2.9 1.5l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4Z" />
                    </svg>
                  </button>
                  {gear && (
                    <div role="menu" data-testid="commands-columns-menu"
                      className="absolute end-0 top-[30px] z-30 w-[190px] rounded-[10px] bg-shell p-1.5 text-start shadow-[0_10px_30px_rgba(10,21,48,0.18)] ring-1 ring-line">
                      <p className="px-2 pb-1 pt-0.5 text-[11px] font-medium text-ink-dim">{c.columns}</p>
                      {(tab === 'table' ? TABLE_COLUMNS : LOG_COLUMNS).map((key) => {
                        const on = !hidden.includes(key);
                        return (
                          <button key={key} type="button" role="menuitemcheckbox" aria-checked={on}
                            onClick={() => setHidden((prev) => on ? [...prev, key] : prev.filter((k) => k !== key))}
                            className="flex h-[28px] w-full items-center gap-2 rounded-[6px] px-2 text-[12px] text-ink hover:bg-shell-2">
                            <span className={`grid size-[13px] shrink-0 place-items-center rounded-[3px] border ${on ? 'border-brand bg-brand text-white' : 'border-line'}`}>
                              {on && <CheckIcon className="size-[9px]" />}
                            </span>
                            <span className="min-w-0 flex-1 truncate text-start">{label(key)}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            {tab === 'table' ? (
              shown.map((device) => {
                const last = latest[device.id];
                return (
                  <tr key={device.id} className="h-[30px] hover:bg-shell-2" data-testid="commands-device-row">
                    <td className="ps-4 pe-1">
                      <input type="checkbox" checked={picked.includes(device.id)} aria-label={device.label}
                        data-testid="commands-device-check"
                        onChange={(e) => setPicked((prev) => e.target.checked ? [...prev, device.id] : prev.filter((id) => id !== device.id))}
                        className="size-[13px] rounded border-line" />
                    </td>
                    {columns.map((key) => (
                      <td key={key} className="whitespace-nowrap ps-1 pe-1">
                        {key === 'device' && (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="size-[7px] shrink-0 rounded-full" style={{ background: device.online ? '#0E8A5F' : '#AAB3C0' }}
                              title={device.online ? c.online : c.offline} />
                            {device.label}
                          </span>
                        )}
                        {key === 'link' && <span className="uppercase text-ink-dim">{c.gprs}</span>}
                        {key === 'command' && <span className="font-mono" dir="ltr">{last?.payload ?? '—'}</span>}
                        {key === 'status' && (
                          <span className="font-medium" style={{ color: last ? statusColor(last.status) : undefined }}>
                            {last ? c.status[last.status] : '—'}
                          </span>
                        )}
                        {key === 'attempts' && <span className="text-ink-dim">{last ? last.attempts : '—'}</span>}
                        {key === 'when' && <span className="text-ink-dim">{last ? new Date(last.createdAt).toLocaleString() : '—'}</span>}
                      </td>
                    ))}
                    <td />
                  </tr>
                );
              })
            ) : (
              <>
                {loading && (
                  <tr><td colSpan={columns.length + 1} className="px-3 py-3 text-[11.5px] text-ink-dim">{c.loading}</td></tr>
                )}
                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={columns.length + 1} className="py-[52px]">
                      <div className="flex flex-col items-center gap-2" data-testid="commands-empty">
                        <SearchIcon className="size-8 text-[#AAB3C0]" />
                        <span className="text-[12px] text-[#AAB3C0]">{c.emptyData}</span>
                      </div>
                    </td>
                  </tr>
                )}
                {rows.map((row) => (
                  <tr key={row.id} className="h-[30px] hover:bg-shell-2" data-testid="commands-log-row">
                    {columns.map((key, index) => (
                      <td key={key} className={`whitespace-nowrap pe-1 ${index === 0 ? 'ps-4' : 'ps-1'}`}>
                        {key === 'device' && (row.vehicleName ?? row.imei)}
                        {key === 'link' && <span className="uppercase text-ink-dim">{row.channel === 'gprs' ? c.gprs : row.channel}</span>}
                        {key === 'command' && <span className="font-mono" dir="ltr">{row.payload}</span>}
                        {key === 'status' && <span className="font-medium" style={{ color: statusColor(row.status) }}>{c.status[row.status] ?? row.status}</span>}
                        {/* A mark, not the answer: the whole text lives in the dialog it opens, so one long
                            answer cannot stretch its row and wreck the table beside it. */}
                        {key === 'reply' && (row.replyText
                          ? (
                            <button type="button" onClick={() => setReply({ device: row.vehicleName ?? row.imei, at: row.replyAt, text: row.replyText ?? '' })}
                              aria-label={c.colReply} title={c.colReply} data-testid={`command-reply-${row.id}`}
                              className="grid size-6 place-items-center rounded text-[#1B6FD8] hover:bg-shell-2">
                              <InfoIcon className="size-[14px]" />
                            </button>
                          )
                          : <span className="text-ink-dim">—</span>)}
                        {key === 'attempts' && <span className="text-ink-dim">{row.attempts}</span>}
                        {key === 'when' && <span className="text-ink-dim">{new Date(row.createdAt).toLocaleString()}</span>}
                        {key === 'who' && <span className="text-ink-dim">{row.createdByEmail ?? '—'}</span>}
                      </td>
                    ))}
                    <td />
                  </tr>
                ))}
              </>
            )}
          </tbody>
        </table>
      </div>

      {tab === 'log' && (
        <TablePagination page={page} totalPages={totalPages} total={total} pageSize={pageSize}
          onPage={setPage} onPageSize={(size) => { setPageSize(size); setPage(1); }} />
      )}
      </>
      )}

      <ReplyDetailsDialog open={reply !== null} reply={reply} onClose={() => setReply(null)} />

      <CommandDialog open={dialog} devices={devices} selected={picked} onClose={() => setDialog(false)}
        onSent={() => { setDialog(false); setTab('log'); setPage(1); setPicked([]); void loadLog(); }} />
    </div>
  );
}
