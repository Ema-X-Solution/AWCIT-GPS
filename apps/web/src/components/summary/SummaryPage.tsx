'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';
import { GearIcon, SummaryIcon } from '@/components/ui/icons';
import { Check, ModalShell, T, paletteVars } from '@/components/reports/injaz-ui';
import {
  SUMMARY_CARDS, SUMMARY_CARDS_KEY, shownCards, type AlertCounts, type CardAnswer,
  type DeviceActivity, type DeviceDistance, type DeviceStatusCounts, type SummaryCardMeta,
  type SummaryCardName, type SummaryPeriod, type TaskCounts,
} from '@/lib/summary';
import { CardNote, CountTable, SummaryCard } from './SummaryCard';
import { DeviceDonut, DistanceBars } from './charts';

/** The zone the day boundaries are counted in: the browser's own, so «اليوم» means the user's day. */
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

interface CardState {
  period: SummaryPeriod;
  data?: CardAnswer<unknown>;
  loading: boolean;
  failed: boolean;
}

/** The screen's own labels are keyed by the api's row keys, which are plain strings. */
const label = (map: Record<string, string>, key: string) => map[key] ?? key;

const initialState = (cards: SummaryCardMeta[]): Record<string, CardState> =>
  Object.fromEntries(cards.map((c) => [c.name, { period: 'week' as SummaryPeriod, loading: false, failed: false }]));

/**
 * The summary screen: the reference platform's «ملخص» rebuilt on our own numbers.
 *
 * Each card is its own call, so a card's period changes that card alone; the whole screen shares one
 * palette (light is the reference's, dark is the shell's) and one page frame.
 */
export function SummaryPage() {
  const t = useT();
  const s = t.summary;
  const { theme } = useTheme();
  const [hidden, setHidden] = useState<string[]>([]);
  const [draftHidden, setDraftHidden] = useState<string[]>([]);
  const [setupOpen, setSetupOpen] = useState(false);

  const visible = useMemo(() => shownCards(hidden), [hidden]);
  const [cards, setCards] = useState<Record<string, CardState>>(() => initialState(SUMMARY_CARDS));

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SUMMARY_CARDS_KEY) ?? '[]');
      if (Array.isArray(saved)) setHidden(saved.filter((v): v is string => typeof v === 'string'));
    } catch { /* a broken preference just means every card is shown */ }
  }, []);

  const load = useCallback(async (name: SummaryCardName, period: SummaryPeriod) => {
    setCards((prev) => ({ ...prev, [name]: { ...prev[name], period, loading: true, failed: false } }));
    try {
      const answer = await api<CardAnswer<unknown>>(`/overview?card=${name}&period=${period}&tz=${encodeURIComponent(zone())}`);
      setCards((prev) => ({ ...prev, [name]: { period, data: answer, loading: false, failed: false } }));
    } catch {
      setCards((prev) => ({ ...prev, [name]: { ...prev[name], period, loading: false, failed: true } }));
    }
  }, []);

  // The first read of each visible card; a card coming back into view after the setup modal reads again.
  useEffect(() => {
    for (const card of visible) {
      const state = cards[card.name];
      if (!state?.data && !state?.loading) void load(card.name, state?.period ?? 'week');
    }
  }, [visible, cards, load]);

  const openSetup = () => { setDraftHidden(hidden); setSetupOpen(true); };
  const saveSetup = () => {
    localStorage.setItem(SUMMARY_CARDS_KEY, JSON.stringify(draftHidden));
    setHidden(draftHidden);
    setSetupOpen(false);
  };

  const body = (card: SummaryCardMeta) => {
    const state = cards[card.name];
    if (!state || state.loading || !state.data) return <CardNote text={state?.failed ? t.common.error : t.common.loading} />;
    switch (card.name) {
      case 'device_activity':
        return <DeviceDonut statuses={(state.data!.data as DeviceActivity).statuses} />;
      case 'device_status_counts':
        return (
          <CountTable rows={(state.data!.data as DeviceStatusCounts).rows.map((row) => ({
            key: row.key, label: label(s.status, row.key), count: row.count,
          }))} />
        );
      case 'latest_events':
        return (
          <CountTable rows={(state.data!.data as AlertCounts).alerts.map((row) => ({
            key: row.type, label: label(s.alert, row.type), count: row.count,
          }))} />
        );
      case 'latest_tasks':
        return (
          <CountTable rows={(state.data!.data as TaskCounts).tasks.map((row) => ({
            key: row.status, label: label(s.task, row.status), count: row.count,
          }))} />
        );
      case 'device_distance': {
        const data = state.data!.data as DeviceDistance;
        return <DistanceBars buckets={data.buckets} series={data.series} />;
      }
      default:
        return null;
    }
  };

  return (
    <div style={{ ...paletteVars(theme), display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: T.soft, fontFamily: T.font }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 49, flexShrink: 0, paddingInline: 12, background: T.white, borderBottom: `1px solid ${T.line}` }}>
        <span style={{ display: 'inline-flex', color: T.accent }}><SummaryIcon className="size-4" /></span>
        <span data-page-title style={{ flex: 1, fontSize: 16, fontWeight: 500, color: T.ink }}>{s.title}</span>
        <button type="button" onClick={openSetup} aria-label={s.setupTitle} title={s.setupTitle}
          style={{ display: 'grid', placeItems: 'center', width: 34, height: 34, borderRadius: 8, border: `1px solid ${T.line}`, background: T.white, color: T.dim }}>
          <GearIcon className="size-4" />
        </button>
      </div>

      <div style={{ minHeight: 0, flex: 1, overflowY: 'auto', padding: 12 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, alignItems: 'start' }}>
          {visible.map((card) => (
            <div key={card.name} style={card.wide ? { gridColumn: '1 / -1' } : undefined}>
              <SummaryCard card={card} period={cards[card.name]?.period ?? 'week'}
                onPeriod={(next) => void load(card.name, next)} wide={card.wide}>
                {body(card)}
              </SummaryCard>
            </div>
          ))}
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
                <div key={card.name} style={{
                  display: 'flex', alignItems: 'center', height: 44, paddingInline: 12, borderRadius: 10,
                  border: `1px solid ${T.line}`, background: T.white,
                }}>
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
