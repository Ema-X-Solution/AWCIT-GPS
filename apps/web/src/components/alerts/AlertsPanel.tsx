'use client';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { formatTime } from '@/lib/format';
import { ALERT_ACCENT, eventTitle, eventValue, type AlertEventRow } from '@/lib/alerts';
import type { MenuAction } from '@/components/ui/RowMenu';
import { RowMenu } from '@/components/ui/RowMenu';
import { BellIcon, ChevronIcon, MenuIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
import { AlertTypeIcon } from './alert-icons';
import { isMuted, setMuted } from '@/lib/alert-sound';

interface Props {
  events: AlertEventRow[];
  query: string;
  onQuery: (q: string) => void;
  selectedId: string | null;
  onSelect: (event: AlertEventRow) => void;
  /** The last read failed: the list says so and offers the retry, never a silent empty state. */
  failed: boolean;
  onRetry: () => void;
  onAdd?: () => void;
  onTable: () => void;
  onRules: () => void;
  menuFor: (event: AlertEventRow) => MenuAction[];
  folded: boolean;
  onFold: (folded: boolean) => void;
  loading: boolean;
}

/**
 * The floating panel the alerts screen puts over the map, to the platform's measurements: a 330x484
 * card, a 57px header with the fold arrow, the bell and the title, then one 56px toolbar carrying the
 * +, the ☰ that opens the events table, the 🔔 that opens the rules and the search field itself.
 *
 * A row is one event, 87px tall, in the platform's four lines: the type's glyph in the rule's colour,
 * the rule's name, the device, the value that raised it and the time. Clicking it opens that moment on
 * the map; the ⋮ beside it holds the row's own actions.
 */
/**
 * The rows the panel draws while its first page is on the way: the real rows' own heights (87px with
 * the value line, 69px without), the 20px glyph column and the bars every other skeleton on the
 * screen is made of, so the card holds its shape instead of collapsing and jumping when it fills.
 */
function PanelSkeleton() {
  const rows = [4, 4, 3, 3, 3];
  return (
    <ul className="py-1" aria-hidden>
      {rows.map((lines, i) => (
        <li key={i} className={i === rows.length - 1 ? '' : 'row-rule'}>
          <div className={`flex items-center gap-2 rounded-[10px] px-1 py-[9px] ${lines === 4 ? 'h-[87px]' : 'h-[69px]'}`}>
            <span className="grid w-[20px] shrink-0 place-items-center">
              <span className="size-5 animate-pulse rounded-full bg-shell-3" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-[6px]">
              <span className="block h-3 w-3/5 animate-pulse rounded bg-shell-3" />
              <span className="block h-3 w-2/5 animate-pulse rounded bg-shell-3" />
              {lines === 4 && <span className="block h-3 w-1/3 animate-pulse rounded bg-shell-3" />}
              <span className="block h-2.5 w-1/2 animate-pulse rounded bg-shell-3" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** An answer that lands inside this window is not worth a flash of bars. */
const SKELETON_DELAY_MS = 150;

export function AlertsPanel({
  events, query, onQuery, selectedId, onSelect, failed, onRetry, onAdd, onTable, onRules, menuFor, folded, onFold, loading,
}: Props) {
  const t = useT();
  // The skeleton waits 150ms before it appears: a first page that lands sooner would only flash it.
  const [skeletonShown, setSkeletonShown] = useState(false);
  useEffect(() => {
    if (!loading) { setSkeletonShown(false); return; }
    const timer = setTimeout(() => setSkeletonShown(true), SKELETON_DELAY_MS);
    return () => clearTimeout(timer);
  }, [loading]);
  // The chime's switch: the operator's own, kept per browser, and the only setting the alerts screen
  // owns globally (everything else about a notification belongs to its rule).
  const [muted, setMutedState] = useState(false);
  useEffect(() => { setMutedState(isMuted()); }, []);
  useEffect(() => {
    const sync = () => setMutedState(isMuted());
    window.addEventListener('awcit:alert-sound', sync);
    return () => window.removeEventListener('awcit:alert-sound', sync);
  }, []);

  if (folded) {
    return (
      <button type="button" onClick={() => onFold(false)} title={t.alerts.panel.unfold} aria-label={t.alerts.panel.unfold}
        className="pointer-events-auto grid size-[35px] shrink-0 place-items-center rounded-[10px] bg-shell text-[#6B7485] shadow-[0_6px_24px_rgba(10,21,48,0.18)] ring-1 ring-black/5 transition hover:bg-shell-2">
        <ChevronIcon className="size-[18px] rtl:rotate-180" />
      </button>
    );
  }

  return (
    <div className="pointer-events-auto flex h-[484px] max-h-full w-[330px] flex-col overflow-hidden rounded-[12px] bg-shell shadow-[0_6px_24px_rgba(10,21,48,0.18)] ring-1 ring-black/5">
      <div className="flex h-[57px] shrink-0 items-center gap-2 border-b border-line px-3">
        <button type="button" onClick={() => onFold(true)} title={t.alerts.panel.fold} aria-label={t.alerts.panel.fold}
          className="grid size-8 shrink-0 place-items-center rounded-[8px] border border-line bg-shell text-[#6B7485] transition hover:bg-shell-2">
          <ChevronIcon className="size-[18px] rtl:rotate-180" />
        </button>
        <BellIcon className="size-3.5 shrink-0 text-brand" />
        <h1 className="min-w-0 shrink-0 truncate text-[16px] font-medium text-ink">{t.alerts.title}</h1>
        <button type="button" role="switch" aria-checked={!muted} aria-label={muted ? t.alerts.table.soundOff : t.alerts.table.soundOn}
          title={muted ? t.alerts.table.soundOff : t.alerts.table.soundOn}
          onClick={() => setMuted(!muted)}
          className={`relative ms-auto grid size-8 shrink-0 place-items-center rounded-[8px] transition hover:bg-shell-2 ${muted ? 'text-ink-dim' : 'text-brand'}`}>
          <BellIcon className="size-[15px]" />
          {muted && <span aria-hidden className="pointer-events-none absolute h-[1.5px] w-[15px] rotate-45 bg-current" />}
        </button>
      </div>

      <div className="flex h-14 shrink-0 items-center gap-2 px-2">
        {/* The search sits at the start edge of the row, and the three commands at the end: the table,
            the rules and the blue plus, last. */}
        {/* The search takes whatever the three commands leave, the way the reference's own group
            fills the row, with its magnifier on the start edge and the placeholder after it. */}
        <div className="relative h-[32px] min-w-0 flex-1 overflow-hidden rounded-[10px] bg-[#F3F5F7]">
          <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t.alerts.panel.search} aria-label={t.alerts.panel.search}
            className="h-full w-full border-0 bg-[#F3F5F7] ps-[48px] pe-2 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
          <SearchIcon className="pointer-events-none absolute start-[10px] top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
        </div>
        <div className="ms-auto flex items-center gap-2">
          <button type="button" onClick={onRules} aria-label={t.alerts.panel.rules} title={t.alerts.panel.rules}
            className="grid h-[32px] w-[38px] shrink-0 place-items-center rounded-[8px] border border-line bg-shell text-brand transition hover:bg-shell-2">
            <BellIcon className="size-[15px]" />
          </button>
          <button type="button" onClick={onTable} aria-label={t.alerts.panel.table} title={t.alerts.panel.table}
            className="grid h-[32px] w-[38px] shrink-0 place-items-center rounded-[8px] border border-line bg-shell text-brand transition hover:bg-shell-2">
            <MenuIcon className="size-[15px]" />
          </button>
          {onAdd && (
            <button type="button" onClick={onAdd} aria-label={t.alerts.panel.add} title={t.alerts.panel.add}
              className="grid h-[32px] w-[38px] shrink-0 place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
              <PlusIcon className="size-[14px]" />
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1 py-2">
        {events.length === 0 ? (
          failed ? (
            <div className="flex h-[93px] flex-col items-center justify-center gap-2 p-4 text-center">
              <p className="text-[13px] font-medium text-danger" role="alert">{t.common.error}</p>
              <button type="button" onClick={onRetry}
                className="h-[30px] rounded-[8px] border border-brand px-3 text-[12px] font-semibold text-brand-ink transition hover:bg-brand-soft">
                {t.common.retry}
              </button>
            </div>
          ) : loading ? (
            skeletonShown ? <PanelSkeleton /> : null
          ) : (
            <div className="flex h-[93px] flex-col items-center justify-center gap-2 p-4 text-center">
              <SearchIcon className="size-8 text-[#AAB3C0]" />
              <p className="text-[14px] text-[#AAB3C0]">{t.alerts.panel.empty}</p>
            </div>
          )
        ) : (
          <ul className="py-1">
            {events.map((event, index) => (
              <li key={event.id} className={index === events.length - 1 ? '' : 'row-rule'}>
                <div role="button" tabIndex={0}
                  onClick={() => onSelect(event)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(event); } }}
                  className={`row-hover-row flex min-h-[69px] cursor-pointer items-center gap-2 rounded-[10px] px-1 py-[9px] transition ${selectedId === event.id ? 'bg-brand-soft' : 'hover:bg-shell-2'}`}>
                  {/* The type's own glyph, from the one map that will take Injaz's artwork later. */}
                  <span className="grid w-[20px] shrink-0 place-items-center" style={{ color: event.rule?.color ?? ALERT_ACCENT }}>
                    <AlertTypeIcon type={event.type} className="size-[20px]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-medium leading-[18px] text-ink">{eventTitle(t, event)}</div>
                    <div className="truncate text-[12px] font-medium leading-[18px] text-ink">{event.vehicle.name}</div>
                    {eventValue(t, event) && (
                      <div className="truncate text-[12px] font-medium leading-[18px] text-ink tabular-nums">{eventValue(t, event)}</div>
                    )}
                    <div className="truncate text-[10px] leading-[15px] text-ink-dim tabular-nums">{formatTime(event.occurredAt, t.dateLocale)}</div>
                  </div>
                  <RowMenu label={t.alerts.panel.options} soonLabel={t.nav.soon} items={menuFor(event)}
                    triggerClassName="row-hover-menu grid size-5 shrink-0 place-items-center rounded-[6px] text-ink-dim transition hover:bg-shell-3 hover:text-ink"
                    iconClassName="size-3.5" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
