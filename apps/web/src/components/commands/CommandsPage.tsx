'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { formatTableTime } from '@/lib/format';
import { Device, PageSize, Vehicle } from '@/lib/types';
import { useTheme } from '@/lib/theme';
import { CommandDevice, CommandRow, ScheduleRow, schedulePayload, scheduleStatusColor, scheduleSummary, statusColor } from '@/lib/commands';
import { paletteVars } from '@/components/reports/injaz-ui';
import { CheckIcon, ChevronIcon, InfoIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
import { TablePagination } from '@/components/ui/TablePagination';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { CommandDialog } from '@/components/commands/CommandDialog';
import { ScheduleDialog } from '@/components/commands/ScheduleDialog';
import { TemplatesTab } from '@/components/commands/TemplatesTab';
import { ReplyDetailsDialog, ReplyDetails } from '@/components/commands/ReplyDetailsDialog';
import { kindLabel } from '@/components/commands/form-bits';

/** The log's columns, in the reference's order, and which of them the server orders by. */
type ColumnKey = 'device' | 'link' | 'command' | 'status' | 'reply' | 'attempts' | 'when' | 'who';
type SortKey = 'link' | 'command' | 'status' | 'attempts' | 'when';

/** The schedule table's columns: the reference's four, plus the state the operator has to see. */
type ScheduleColumn = 'link' | 'command' | 'scheduleIn' | 'kind' | 'devices' | 'status';

const LOG_COLUMNS: ColumnKey[] = ['device', 'link', 'command', 'status', 'reply', 'attempts', 'when', 'who'];
const SCHEDULE_COLUMNS: ScheduleColumn[] = ['link', 'command', 'scheduleIn', 'kind', 'devices', 'status'];
/** The five the reference draws arrows on. The device and the sender are not ordered by. */
const SORTABLE: SortKey[] = ['link', 'command', 'status', 'attempts', 'when'];

/**
 * «إرسال الأوامر», as the platform AWCIT compares with draws it: a page of its own, with no map under it.
 *
 * Three tabs, and only three. «الجدول» is what is scheduled: a command saved with a time, which the api
 * sends when that time comes. «السجلات» is every command that was sent, newest first, with what the
 * device answered. «قوالب جي بي آر إس» is the saved texts.
 *
 * Nothing is selected in the table: the operator presses + and picks the devices inside the dialog, the
 * way the reference does it. A tick in a row and a button at the other end of the page is two places to
 * look for one decision, and the row you ticked is easy to lose behind a scroll.
 */
export function CommandsPage() {
  const t = useT();
  const c = t.commands;
  const { theme } = useTheme();
  const [tab, setTab] = useState<'table' | 'log' | 'templates'>('table');
  const [devices, setDevices] = useState<CommandDevice[]>([]);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<CommandRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(20);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleFailed, setScheduleFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  // The header's own state: the column it orders by, and the columns the gear has switched off.
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'when', dir: 'desc' });
  const [hidden, setHidden] = useState<string[]>([]);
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

  // The fleet, with the vehicle each device names. The dialogs pick from this list.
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
          return {
            id: d.id, imei: d.imei, label: car ? `${car.name} · ${d.imei}` : d.imei,
            online: Boolean(car?.online), group: car?.groupName ?? null,
          };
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

  const loadSchedules = useCallback(async () => {
    setScheduleLoading(true);
    setScheduleFailed(false);
    try {
      const answer = await api<{ rows: ScheduleRow[] }>('/commands/schedules?limit=200');
      setSchedules(answer.rows ?? []);
    } catch {
      setSchedules([]);
      setScheduleFailed(true);
    } finally {
      setScheduleLoading(false);
    }
  }, []);

  useEffect(() => { void loadSchedules(); }, [loadSchedules]);

  const shownSchedules = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return schedules;
    return schedules.filter((row) => `${schedulePayload(row)} ${row.kind} ${row.status}`.toLowerCase().includes(needle));
  }, [schedules, query]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const logColumns = LOG_COLUMNS.filter((key) => !hidden.includes(key));
  const scheduleColumns = SCHEDULE_COLUMNS.filter((key) => !hidden.includes(key));
  const label = (key: ColumnKey | ScheduleColumn) => ({
    device: c.colDevice, link: c.colLink, command: c.colCommand, status: c.colStatus,
    reply: c.colReply, attempts: c.colAttempts, when: c.colWhen, who: c.colWho,
    scheduleIn: c.colScheduleIn, kind: c.colKind, devices: c.colDevices,
  }[key]);

  /** A header click: the same column flips, a new one starts at the direction that reads first. */
  const order = (key: SortKey) => setSort((prev) => prev.key === key
    ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: key === 'when' ? 'desc' : 'asc' });

  async function cancelSchedule(id: string) {
    // Optimistic on purpose: the row leaves the table at once, and a failure puts it back by reloading.
    setSchedules((prev) => prev.filter((row) => row.id !== id));
    try {
      await api(`/commands/schedules/${id}`, { method: 'DELETE' });
    } catch {
      setScheduleFailed(true);
    } finally {
      void loadSchedules();
    }
  }

  return (
    // The palette the dialog is drawn from: ModalShell and the fields read --rp-* variables, and a page
    // that does not set them draws a dialog with no surface of its own.
    <div className="flex h-full min-h-0 flex-col bg-shell" style={paletteVars(theme)} data-testid="commands-page">
      {/* The page's own header: back to the map and the name, as the reference's screen has. */}
      <div className="flex h-[49px] shrink-0 items-center gap-1 border-b border-line px-3">
        <Link href="/" aria-label={c.backToMap} title={c.backToMap} data-testid="commands-back"
          className="grid size-7 place-items-center rounded text-ink-dim hover:bg-shell-2 hover:text-ink">
          <ChevronIcon className="size-[15px] rotate-180 rtl:rotate-0" />
        </Link>
        <h1 className="text-[14px] font-medium text-ink">{c.title}</h1>
      </div>

      {/* The tabs, on the reference's own strip. On a phone the three do not fit side by side, so the
          strip scrolls on its own instead of widening the page and dragging every dialog off-centre. */}
      <div className="flex h-12 shrink-0 items-stretch overflow-x-auto bg-shell-2">
        {([['table', c.tabTable], ['log', c.tabLog], ['templates', c.tabTemplates]] as ['table' | 'log' | 'templates', string][]).map(([key, text]) => (
          <button key={key} type="button" onClick={() => setTab(key)} role="tab" aria-selected={tab === key}
            data-testid={`commands-tab-${key}`}
            className={`relative flex h-12 shrink-0 min-w-[140px] items-center justify-center whitespace-nowrap border-y border-line px-4 text-[12px] font-medium transition sm:min-w-[169px] ${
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
      {/* The toolbar: the search at the reading edge, and the two actions that start a command at the
          other end - the + opens the send dialog, and the schedule opens the one that saves a time. */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-3">
        <div className="relative h-[32px] w-[250px] shrink-0 max-sm:w-full">
          <SearchIcon className="pointer-events-none absolute end-2 top-1/2 size-3 -translate-y-1/2 text-muted" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={c.search} aria-label={c.search}
            data-testid="commands-search"
            className="h-[32px] w-full rounded-[20px] border border-line bg-shell-2 ps-3 pe-8 text-[12px] font-medium text-ink outline-none placeholder:text-muted" />
        </div>
        {tab === 'table' && (
          <div className="ms-auto flex items-center gap-2">
            <button type="button" onClick={() => setScheduleOpen(true)} data-testid="commands-add-schedule"
              className="h-[34px] rounded-lg border border-[#0aa5ca] bg-shell px-[18px] text-[14px] font-medium text-[#0aa5ca] hover:bg-shell-2">
              {c.addSchedule}
            </button>
            <button type="button" onClick={() => setDialog(true)} aria-label={c.newCommand} title={c.newCommand}
              data-testid="commands-open-dialog"
              className="grid h-[34px] w-[52px] place-items-center rounded-lg border border-[#0aa5ca] bg-[#0aa5ca] text-white transition hover:bg-[#0a94b8]">
              <PlusIcon className="size-[14px]" />
            </button>
          </div>
        )}
      </div>

      <div className="relative min-w-0 flex-1 overflow-auto">
        {(failed || scheduleFailed) && <p role="alert" className="px-3 py-2 text-[12px] text-[#DF1B41]">{t.common.error}</p>}
        {/* `min-w-max`: the columns keep the width their content needs and the box scrolls sideways on a
            phone, instead of the last columns being cut off at the screen's edge with nothing to scroll. */}
        <table className="w-full min-w-max border-collapse border-b border-line text-[12px] text-ink">
          <thead className="sticky top-0 z-10">
            <tr>
              {tab === 'table'
                ? scheduleColumns.map((key, index) => (
                  <th key={key} className={`h-[35px] whitespace-nowrap border-b border-line bg-shell py-2 text-start text-[12px] font-medium ${index === 0 ? 'ps-4 pe-1' : 'ps-1 pe-1'}`}>
                    {label(key)}
                  </th>
                ))
                : logColumns.map((key, index) => {
                  const sortable = SORTABLE.includes(key as SortKey);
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
                      {(tab === 'table' ? SCHEDULE_COLUMNS : LOG_COLUMNS).map((key) => {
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
              <>
                {scheduleLoading && <TableSkeleton columns={scheduleColumns.length} rows={6} rowHeight={30} />}
                {!scheduleLoading && shownSchedules.length === 0 && (
                  <tr>
                    <td colSpan={scheduleColumns.length + 1} className="py-[52px]">
                      <div className="flex flex-col items-center gap-2" data-testid="commands-empty">
                        <SearchIcon className="size-8 text-[#AAB3C0]" />
                        <span className="text-[12px] text-[#AAB3C0]">{query.trim() ? c.emptyData : c.scheduleEmpty}</span>
                      </div>
                    </td>
                  </tr>
                )}
                {shownSchedules.map((row) => (
                  <tr key={row.id} className="h-[30px] hover:bg-shell-2" data-testid="schedule-row">
                    {scheduleColumns.map((key, index) => (
                      <td key={key} className={`whitespace-nowrap pe-1 ${index === 0 ? 'ps-4' : 'ps-1'}`}>
                        {key === 'link' && <span className="uppercase text-ink-dim">{row.channel === 'gprs' ? c.gprs : row.channel}</span>}
                        {key === 'command' && <span className="font-mono" dir="ltr">{schedulePayload(row) || '—'}</span>}
                        {key === 'scheduleIn' && (
                          // The rule as a person reads it: «باستمرار» says at which minute, a weekly one
                          // says which days, and an exact one is the instant it was saved with.
                          <span className="text-ink-dim" data-testid={`schedule-in-${row.id}`}>
                            {scheduleSummary(row, c)}
                          </span>
                        )}
                        {key === 'kind' && <span>{kindLabel(c, row.kind)}</span>}
                        {key === 'devices' && <span className="text-ink-dim">{row.deviceCount}</span>}
                        {key === 'status' && (
                          <span className="font-medium" style={{ color: scheduleStatusColor(row.status) }}
                            title={row.lastError ?? undefined} data-testid={`schedule-status-${row.id}`}>
                            {c.scheduleStatus[row.status] ?? row.status}
                            {/* The reason it failed, on the row itself: a tooltip is not visible to someone
                                reading the table, and the schedule keeps running either way. */}
                            {row.lastError && (
                              <span className="ms-1 text-[10.5px] font-normal text-[#DF1B41]">· {row.lastError}</span>
                            )}
                          </span>
                        )}
                      </td>
                    ))}
                    <td className="ps-1 pe-1">
                      <button type="button" onClick={() => void cancelSchedule(row.id)} aria-label={c.scheduleCancel}
                        title={c.scheduleCancel} data-testid={`schedule-cancel-${row.id}`}
                        className="grid size-6 place-items-center rounded text-ink-dim hover:bg-shell-2 hover:text-[#DF1B41]">✕</button>
                    </td>
                  </tr>
                ))}
              </>
            ) : (
              <>
                {loading && <TableSkeleton columns={logColumns.length} rows={6} rowHeight={30} />}
                {!loading && rows.length === 0 && (
                  <tr>
                    <td colSpan={logColumns.length + 1} className="py-[52px]">
                      <div className="flex flex-col items-center gap-2" data-testid="commands-empty">
                        <SearchIcon className="size-8 text-[#AAB3C0]" />
                        <span className="text-[12px] text-[#AAB3C0]">{c.emptyData}</span>
                      </div>
                    </td>
                  </tr>
                )}
                {rows.map((row) => (
                  <tr key={row.id} className="h-[30px] hover:bg-shell-2" data-testid="commands-log-row">
                    {logColumns.map((key, index) => (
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
                        {key === 'when' && <span className="text-ink-dim">{formatTableTime(row.createdAt)}</span>}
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

      <CommandDialog open={dialog} devices={devices} selected={[]} onClose={() => setDialog(false)}
        onSent={() => { setDialog(false); setTab('log'); setPage(1); void loadLog(); }} />

      <ScheduleDialog open={scheduleOpen} devices={devices} onClose={() => setScheduleOpen(false)}
        onSaved={() => { setScheduleOpen(false); setSaved(true); setTimeout(() => setSaved(false), 2500); void loadSchedules(); }} />

      {saved && (
        <p role="status" data-testid="schedule-saved"
          className="fixed bottom-4 end-4 z-[30002] rounded-lg bg-shell px-3 py-2 text-[12px] text-ink shadow-xl ring-1 ring-line">
          {c.scheduleSaved}
        </p>
      )}
    </div>
  );
}
