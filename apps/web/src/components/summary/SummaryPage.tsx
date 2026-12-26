'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { zoneTimeText } from '@/lib/time-zone';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { useTheme } from '@/lib/theme';
import { GearIcon, RefreshIcon, SummaryIcon } from '@/components/ui/icons';
import { Check, ModalShell, T, paletteVars } from '@/components/reports/injaz-ui';
import {
  SUMMARY_CARDS, SUMMARY_CARDS_KEY, shownCards, type AlertCounts, type CardAnswer,
  type DeviceActivity, type DeviceDistance, type DeviceStatusCounts, type SummaryCardMeta,
  type SummaryCardName, type SummaryPeriod, type TaskCounts,
} from '@/lib/summary';
import { CardNote, SummaryCard } from './SummaryCard';
import { DeviceDonut, DistanceBars } from './charts';
import { CardBody, Kpi, RankRow } from './parts';
import { APP_TIME_ZONE } from '@/lib/time-zone';

/** The zone the day boundaries are counted in: the platform's own, so «اليوم» means today in Riyadh. */
const zone = () => APP_TIME_ZONE;

/** The screen's own labels are keyed by the api's row keys, which are plain strings. */
const label = (map: Record<string, string>, key: string) => map[key] ?? key;

/**
 * An alert type's name, taken from the alerts screen's own dictionary so the twenty types read the
 * same on both screens: one name per type, never a code and never a second wording.
 */
const alertNames = (type: string, map: Record<string, string>) => map[type] ?? type;

/** One hue per alert type, so the three rows read apart at a glance. */
const ALERT_COLORS: Record<string, string> = {
  geofence_enter: '#00AD5C', geofence_exit: '#FBBC55', overspeed: '#DF1B41',
};
const TASK_COLORS: Record<string, string> = {
  new: '#0AA5CA', in_progress: '#FBBC55', done: '#00AD5C', failed: '#DF1B41',
};

interface CardState {
  period: SummaryPeriod;
  data?: CardAnswer<unknown>;
  loading: boolean;
  failed: boolean;
}

const initialState = (cards: SummaryCardMeta[]): Record<string, CardState> =>
  Object.fromEntries(cards.map((c) => [c.name, { period: 'week' as SummaryPeriod, loading: false, failed: false }]));

const km = (value: number) => Math.round(value).toLocaleString('en-US');

/**
 * The summary screen: one page that answers «how is the fleet doing» in the first two lines.
 *
 * The layout is a hierarchy, not a grid of equal boxes: a strip of five figures that carry the
 * headline numbers, then the two cards that need room (the distance chart across eight columns and
 * the device split beside it), then the two lists that read best narrow. The period is one choice
 * for the whole screen, and every card keeps its own ⋮ for the times a single card is asked a
 * different question.
 */
export function SummaryPage() {
  const t = useT();
  const s = t.summary;
  const { theme } = useTheme();
  const [hidden, setHidden] = useState<string[]>([]);
  const [draftHidden, setDraftHidden] = useState<string[]>([]);
  const [setupOpen, setSetupOpen] = useState(false);
  const [period, setPeriod] = useState<SummaryPeriod>('week');
  // The clock the screen last read the api at, so the page says how fresh its numbers are.
  const [updated, setUpdated] = useState('—');
  const [cards, setCards] = useState<Record<string, CardState>>(() => initialState(SUMMARY_CARDS));

  const visible = useMemo(() => shownCards(hidden), [hidden]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SUMMARY_CARDS_KEY) ?? '[]');
      if (Array.isArray(saved)) setHidden(saved.filter((v): v is string => typeof v === 'string'));
    } catch { /* a broken preference just means every card is shown */ }
  }, []);

  // Every card asked for is read once and then left alone. The screen is a snapshot the operator
  // reads, not a live board: nothing here polls. A card is read again only when the period changes
  // or when the refresh button is pressed.
  const asked = useRef(new Set<string>());
  const inFlight = useRef(new Map<string, AbortController>());

  const load = useCallback(async (name: SummaryCardName, next: SummaryPeriod, force = false) => {
    const key = `${name}:${next}`;
    if (!force && asked.current.has(key)) return;
    asked.current.add(key);
    // A second ask for the same card replaces the first: the answer that is already on its way for
    // the old period is not wanted any more.
    inFlight.current.get(key)?.abort();
    const control = new AbortController();
    inFlight.current.set(key, control);
    setCards((prev) => ({ ...prev, [name]: { ...prev[name], period: next, loading: true, failed: false } }));
    try {
      const answer = await api<CardAnswer<unknown>>(`/overview?card=${name}&period=${next}&tz=${encodeURIComponent(zone())}`, { signal: control.signal });
      setCards((prev) => ({ ...prev, [name]: { period: next, data: answer, loading: false, failed: false } }));
      // The platform's clock, not the reader's: two people opening the same summary read the same minute.
      setUpdated(zoneTimeText(new Date()));
    } catch (error) {
      // Leaving the screen cancels the read; that is not a card that failed.
      if ((error as Error)?.name === 'AbortError') return;
      asked.current.delete(key);
      setCards((prev) => ({ ...prev, [name]: { ...prev[name], period: next, loading: false, failed: true } }));
    } finally {
      if (inFlight.current.get(key) === control) inFlight.current.delete(key);
    }
  }, []);

  // One read per visible card, on opening the screen and when the period changes.
  useEffect(() => {
    for (const card of visible) void load(card.name, card.period ? period : 'week');
  }, [visible, period, load]);

  // A read still in flight when the screen closes is cut, so it never lands on an unmounted page.
  useEffect(() => () => {
    for (const control of inFlight.current.values()) control.abort();
    inFlight.current.clear();
  }, []);

  const refreshAll = useCallback(() => {
    for (const card of visible) void load(card.name, card.period ? period : 'week', true);
  }, [visible, period, load]);

  const openSetup = () => { setDraftHidden(hidden); setSetupOpen(true); };
  const saveSetup = () => {
    localStorage.setItem(SUMMARY_CARDS_KEY, JSON.stringify(draftHidden));
    setHidden(draftHidden);
    setSetupOpen(false);
  };

  const dataOf = <V,>(name: SummaryCardName): V | undefined => cards[name]?.data?.data as V | undefined;
  const devices = dataOf<DeviceStatusCounts>('device_status_counts');
  const distance = dataOf<DeviceDistance>('device_distance');
  const alerts = dataOf<AlertCounts>('latest_events');
  const tasks = dataOf<TaskCounts>('latest_tasks');

  // A figure nobody has read yet is drawn as a bar, never as a zero: each card fills in its own tile
  // the moment its answer lands, and a re-read of a card already on screen keeps the old number.
  const ready = (name: SummaryCardName) => Boolean(cards[name]?.data);
  const count = (key: string) => devices?.rows.find((r) => r.key === key)?.count ?? 0;
  const totalDistance = distance?.series.reduce((sum, row) => sum + row.values.reduce((a, b) => a + b, 0), 0) ?? 0;
  const days = Math.max(1, distance?.buckets.length ?? 1);
  const openTasks = (tasks?.tasks.find((r) => r.status === 'new')?.count ?? 0)
    + (tasks?.tasks.find((r) => r.status === 'in_progress')?.count ?? 0);
  const alertTotal = alerts?.alerts.reduce((sum, row) => sum + row.count, 0) ?? 0;
  const online = count('online');
  const total = count('total');
  const share = (value: number, whole: number) => (whole > 0 ? value / whole : 0);

  const body = (card: SummaryCardMeta) => {
    const state = cards[card.name];
    // A card that is still reading keeps its box: the summary is a grid, and a line of text in one cell
    // pulls every other card up while it waits.
    if (state?.failed) return <CardNote text={t.common.error} />;
    if (!state || state.loading || !state.data) return <CardSkeleton />;
    switch (card.name) {
      case 'device_activity':
        return <DeviceDonut statuses={(state.data.data as DeviceActivity).statuses} />;
      case 'device_status_counts':
        return (
          <CardBody>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, height: '100%', flexWrap: 'wrap', justifyContent: 'center' }}>
              <DeviceDonut statuses={[{ key: 'online', count: online }, { key: 'offline', count: count('offline') }]} size={120} legend={false} />
              <div style={{ minWidth: 0, flex: '1 1 190px' }}>
                {(state.data.data as DeviceStatusCounts).rows.filter((row) => row.key !== 'total').map((row) => (
                  <RankRow key={row.key} label={label(s.status, row.key)} count={row.count}
                    share={share(row.count, Math.max(1, total))}
                    color={row.key === 'online' ? '#6AD09D' : row.key === 'offline' ? '#DF1B41' : row.key === 'expired' ? '#FBBC55' : T.dim} />
                ))}
              </div>
            </div>
          </CardBody>
        );
      case 'latest_events': {
        const rows = (state.data.data as AlertCounts).alerts;
        return (
          <CardBody pad={0}>
            {/* Twenty types are taller than the card, so the rows scroll and the total stays put. */}
            <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 16px 4px' }}>
                {rows.map((row) => (
                  <RankRow key={row.type} label={alertNames(row.type, t.alerts.type)} count={row.count}
                    share={share(row.count, Math.max(1, alertTotal))} color={ALERT_COLORS[row.type] ?? T.accent} />
                ))}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0, padding: '10px 16px 12px', borderTop: `1px solid ${T.line}`, fontSize: 12, color: T.dim }}>
                <span style={{ flex: 1 }}>{s.total}</span>
                <span style={{ fontSize: 16, fontWeight: 700, color: T.ink }}>{alertTotal.toLocaleString('en-US')}</span>
              </div>
            </div>
          </CardBody>
        );
      }
      case 'latest_tasks': {
        const rows = (state.data.data as TaskCounts).tasks;
        return (
          <CardBody>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gridTemplateRows: 'repeat(2, minmax(0, 1fr))', gap: 10, height: '100%' }}>
              {rows.map((row) => (
                <div key={row.status} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 6, padding: 12, borderRadius: 10, background: T.soft }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: T.dim }}>
                    <span style={{ width: 7, height: 7, borderRadius: '50%', background: TASK_COLORS[row.status] ?? T.accent }} />
                    {label(s.task, row.status)}
                  </span>
                  <span style={{ fontSize: 26, fontWeight: 700, color: T.ink, fontVariantNumeric: 'tabular-nums' }}>{row.count.toLocaleString('en-US')}</span>
                </div>
              ))}
            </div>
          </CardBody>
        );
      }
      case 'device_distance': {
        const data = state.data.data as DeviceDistance;
        return <DistanceBars buckets={data.buckets} series={data.series} />;
      }
      default:
        return null;
    }
  };

  const cardFor = (name: SummaryCardName) => visible.find((c) => c.name === name);

  return (
    <div style={{ ...paletteVars(theme), display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: T.soft, fontFamily: T.font }}>
      <style>{`
        /* Grow into a tall window, but never shrink under the rows' own height: a shorter window
           scrolls instead, which is what keeps one card from ever drawing over the next. */
        .sum-grid { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); gap: 12px;
          flex: 1 0 auto; min-height: 0;
          grid-template-rows: minmax(380px, 1.15fr) minmax(260px, 1fr); }
        .sum-fill { height: 100%; }
        .sum-col { min-width: 0; }
        .sum-col-8 { grid-column: span 8; } .sum-col-4 { grid-column: span 4; }
        .sum-col-7 { grid-column: span 7; } .sum-col-5 { grid-column: span 5; }
        @media (max-width: 1100px) {
          .sum-col-8, .sum-col-4, .sum-col-7, .sum-col-5 { grid-column: span 12; }
          .sum-grid { grid-template-rows: none; }
          .sum-fill { height: auto; }
        }
        @media (max-width: 720px) {
          .sum-head { padding-inline: 12px !important; }
          .sum-body { padding: 12px !important; }
          .sum-kpis > .sum-col { grid-column: span 6 !important; }
        }
      `}</style>
      <header className="sum-head" style={{ display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0, minHeight: 68, paddingInline: 20, background: T.white, borderBottom: `1px solid ${T.line}` }}>
        <span style={{ display: 'grid', placeItems: 'center', width: 34, height: 34, borderRadius: 10, background: T.soft, color: T.accent }}>
          <SummaryIcon className="size-4" />
        </span>
        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span data-page-title style={{ fontSize: 18, fontWeight: 600, color: T.ink }}>{s.title}</span>
          <span style={{ fontSize: 11.5, color: T.dim }}>{s.updatedAt} {updated}</span>
        </span>
        <span style={{ flex: 1 }} />
        <span role="group" aria-label={s.options} style={{ display: 'flex', alignItems: 'center', gap: 2, padding: 3, borderRadius: 10, background: T.soft }}>
          {(['day', 'week', 'month'] as SummaryPeriod[]).map((key) => {
            const active = key === period;
            return (
              <button key={key} type="button" aria-pressed={active} onClick={() => setPeriod(key)}
                style={{
                  height: 28, paddingInline: 14, borderRadius: 8, fontSize: 12, fontWeight: active ? 600 : 400,
                  color: active ? T.ink : T.dim, background: active ? T.white : 'transparent',
                  boxShadow: active ? '0 1px 3px rgba(17,37,62,0.12)' : 'none',
                }}>
                {s.period[key]}
              </button>
            );
          })}
        </span>
        <button type="button" onClick={refreshAll} aria-label={t.common.refresh} title={t.common.refresh}
          style={{ display: 'grid', placeItems: 'center', width: 34, height: 34, borderRadius: 10, border: `1px solid ${T.line}`, background: T.white, color: T.dim }}>
          <RefreshIcon className="size-4" />
        </button>
        <button type="button" onClick={openSetup} aria-label={s.setupTitle} title={s.setupTitle}
          style={{ display: 'grid', placeItems: 'center', width: 34, height: 34, borderRadius: 10, border: `1px solid ${T.line}`, background: T.white, color: T.dim }}>
          <GearIcon className="size-4" />
        </button>
      </header>

      <div className="sum-body" style={{ minHeight: 0, flex: 1, overflowY: 'auto', padding: '16px 20px 20px', display: 'flex' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, flex: 1, minHeight: 0, maxWidth: 1720, marginInline: 'auto' }}>
          {/* The five figures that answer the screen's question before any chart is read. */}
          <section className="sum-grid sum-kpis" style={{ flex: 'none', gridTemplateRows: 'auto' }}>
            <div className="sum-col" style={{ gridColumn: 'span 3', background: T.white, border: `1px solid ${T.line}`, borderRadius: 14 }}>
              <Kpi label={s.devices} value={total.toLocaleString('en-US')} sub={s.status.total} loading={!ready('device_status_counts')} />
            </div>
            <div className="sum-col" style={{ gridColumn: 'span 3', background: T.white, border: `1px solid ${T.line}`, borderRadius: 14 }}>
              <Kpi label={s.status.online} value={online.toLocaleString('en-US')} tone="ok"
                sub={`${Math.round(share(online, Math.max(1, total)) * 100)}%`} loading={!ready('device_status_counts')} />
            </div>
            <div className="sum-col" style={{ gridColumn: 'span 2', background: T.white, border: `1px solid ${T.line}`, borderRadius: 14 }}>
              <Kpi label={s.status.offline} value={count('offline').toLocaleString('en-US')} tone="bad"
                sub={`${Math.round(share(count('offline'), Math.max(1, total)) * 100)}%`} loading={!ready('device_status_counts')} />
            </div>
            <div className="sum-col" style={{ gridColumn: 'span 2', background: T.white, border: `1px solid ${T.line}`, borderRadius: 14 }}>
              <Kpi label={s.distanceTravelled} value={km(totalDistance)} unit={s.km} tone="accent"
                sub={`${km(totalDistance / days)} ${s.km} / ${s.period.day}`} loading={!ready('device_distance')} />
            </div>
            <div className="sum-col" style={{ gridColumn: 'span 2', background: T.white, border: `1px solid ${T.line}`, borderRadius: 14 }}>
              <Kpi label={s.openTasks} value={openTasks.toLocaleString('en-US')} sub={s.tasksOpenHint} loading={!ready('latest_tasks')} />
            </div>
          </section>

          <div className="sum-grid">
            {cardFor('device_distance') && (
              <div className="sum-col sum-col-8">
                <SummaryCard card={cardFor('device_distance')!} period={period} wide fill
                  onPeriod={(next) => { setPeriod(next); void load('device_distance', next); }}
                  hint={ready('device_distance') ? `${km(totalDistance)} ${s.km}` : undefined}
                  figure={ready('device_distance')
                    ? <span style={{ fontSize: 20, fontWeight: 700, color: T.ink, fontVariantNumeric: 'tabular-nums' }}>{km(totalDistance)}<span style={{ fontSize: 11, fontWeight: 500, color: T.dim, marginInlineStart: 4 }}>{s.km}</span></span>
                    : undefined}>
                  {body(cardFor('device_distance')!)}
                </SummaryCard>
              </div>
            )}
            {cardFor('device_status_counts') && (
              <div className="sum-col sum-col-4">
                <SummaryCard card={cardFor('device_status_counts')!} period={period} wide fill hint={s.devicesHint}>
                  {body(cardFor('device_status_counts')!)}
                </SummaryCard>
              </div>
            )}
            {cardFor('latest_events') && (
              <div className="sum-col sum-col-7">
                <SummaryCard card={cardFor('latest_events')!} period={period} fill
                  onPeriod={(next) => void load('latest_events', next)}
                  hint={ready('latest_events') ? `${alertTotal.toLocaleString('en-US')} ${s.inPeriod}` : undefined}>
                  {body(cardFor('latest_events')!)}
                </SummaryCard>
              </div>
            )}
            {cardFor('latest_tasks') && (
              <div className="sum-col sum-col-5">
                <SummaryCard card={cardFor('latest_tasks')!} period={period} fill
                  onPeriod={(next) => void load('latest_tasks', next)} hint={s.inPeriod}>
                  {body(cardFor('latest_tasks')!)}
                </SummaryCard>
              </div>
            )}
          </div>
        </div>
      </div>

      <ModalShell open={setupOpen} title={s.setupTitle} width={620} onClose={() => setSetupOpen(false)}
        icon={<span style={{ display: 'inline-flex', color: T.accent }}><SummaryIcon className="size-4" /></span>}
        footer={
          <>
            <button type="button" onClick={() => setSetupOpen(false)}
              style={{ height: 34, padding: '0 18px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.white, color: T.accent, fontSize: 14, fontWeight: 500 }}>
              {s.cancel}
            </button>
            <button type="button" onClick={saveSetup} data-testid="summary-setup-save"
              style={{ height: 34, padding: '0 18px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.accent, color: T.white, fontSize: 14, fontWeight: 500 }}>
              {s.save}
            </button>
          </>
        }>
        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ fontSize: 12, color: T.dim }}>{s.setupHint}</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
            {SUMMARY_CARDS.map((card) => {
              const on = !draftHidden.includes(card.name);
              return (
                <div key={card.name} style={{ display: 'flex', alignItems: 'center', height: 44, paddingInline: 12, borderRadius: 10, border: `1px solid ${T.line}`, background: T.white }}>
                  <Check checked={on} label={s[card.title]}
                    onChange={(next) => setDraftHidden((prev) => next ? prev.filter((n) => n !== card.name) : [...prev, card.name])} />
                </div>
              );
            })}
          </div>
        </div>
      </ModalShell>
    </div>
  );
}
