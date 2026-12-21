'use client';
import { useEffect, useMemo, useState } from 'react';
import { REPORT_FORMATS, REPORT_TYPES, reportHasField, reportTypeById, reportTypeName, type ReportFormat } from '@awcit/core';
import { useLang, useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';
import { CloseIcon } from '@/components/ui/icons';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { createSavedReport, generateReport, updateSavedReport, type SavedReport } from '@/lib/report-api';

interface Props {
  open: boolean;
  vehicles: Vehicle[];
  initial: SavedReport | null;
  onClose: () => void;
  onSaved: (row: SavedReport) => void;
}

const ACCENT = '#0AA5CA';
const HAIRLINE = '#DDE3E8';
const field = 'h-[30px] w-full rounded-[10px] border border-[#30313D] bg-white px-2 text-[12px] text-ink outline-none focus:border-brand';
const label = 'block text-[12px] font-medium text-ink';

const pad = (n: number) => String(n).padStart(2, '0');
/** A local date as the input wants it: `2026-12-21T00:00`. */
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * The report form, at the reference's own size (982×772): title, type, format, the period with its
 * two ends, the weekday control, the vehicles, the speed limit, and the delivery block.
 *
 * Fields whose data we do not store yet are shown and disabled with the reason, rather than hidden
 * or left to do nothing: the form keeps the reference's shape and still tells the truth.
 */
export function ReportFormDialog({ open, vehicles, initial, onClose, onSaved }: Props) {
  const t = useT();
  const { lang } = useLang();
  const r = t.reports.form;

  const [title, setTitle] = useState('');
  const [typeId, setTypeId] = useState(3);
  const [format, setFormat] = useState<ReportFormat>('html');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);
  const [speedLimit, setSpeedLimit] = useState('');
  const [skipEmpty, setSkipEmpty] = useState(false);
  const [busy, setBusy] = useState<'generate' | 'save' | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today.getTime() + 24 * 3600 * 1000);
    setTitle(initial?.name ?? '');
    setTypeId(initial?.typeId ?? 3);
    setFormat((initial?.format as ReportFormat) ?? 'html');
    setFrom(localInput(initial?.fromAt ? new Date(initial.fromAt) : today));
    setTo(localInput(initial?.toAt ? new Date(initial.toAt) : tomorrow));
    setWeekdays([]);
    setVehicleIds(initial?.vehicleIds ?? []);
    setSpeedLimit(initial?.speedLimit ? String(initial.speedLimit) : '');
    setSkipEmpty(initial?.skipEmpty ?? false);
    setError('');
    setBusy(null);
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose, busy]);

  const type = reportTypeById(typeId);
  const needsSpeed = reportHasField(type, 'speed_limit');
  const needsPeriod = reportHasField(type, 'period');
  const deviceOptions = useMemo(
    () => vehicles.map((v) => ({ key: v.id, label: v.plate ? `${v.name} — ${v.plate}` : v.name })),
    [vehicles],
  );

  if (!open) return null;

  const payload = () => ({
    name: title.trim(),
    typeId,
    format,
    fromAt: from ? new Date(from).toISOString() : null,
    toAt: to ? new Date(to).toISOString() : null,
    vehicleIds,
    speedLimit: needsSpeed && speedLimit ? Number(speedLimit) : null,
    skipEmpty,
    addresses: true,
    zonesInstead: false,
    emails: initial?.emails ?? [],
    schedule: initial?.schedule ?? 'none',
    scheduleTime: initial?.scheduleTime ?? null,
    scheduleDay: initial?.scheduleDay ?? null,
  });

  const missing = (): string => {
    if (!title.trim()) return r.requiredTitle;
    if (vehicleIds.length === 0) return r.requiredDevices;
    if (needsSpeed && !speedLimit) return r.requiredSpeed;
    if (needsPeriod && (!from || !to)) return r.requiredPeriod;
    if (needsPeriod && new Date(to) <= new Date(from)) return r.badPeriod;
    return '';
  };

  const onGenerate = async () => {
    const problem = missing();
    if (problem) { setError(problem); return; }
    setBusy('generate');
    setError('');
    try {
      await generateReport({
        typeId,
        format,
        from: needsPeriod && from ? new Date(from).toISOString() : undefined,
        to: needsPeriod && to ? new Date(to).toISOString() : undefined,
        vehicleIds,
        speedLimit: needsSpeed && speedLimit ? Number(speedLimit) : undefined,
        skipEmpty,
        weekdays,
        lang: lang === 'ar' ? 'ar' : 'en',
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        title: title.trim(),
        savedReportId: initial?.id,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setBusy(null);
    }
  };

  const onSave = async () => {
    const problem = missing();
    if (problem) { setError(problem); return; }
    setBusy('save');
    setError('');
    try {
      const body = payload();
      const saved = initial ? await updateSavedReport(initial.id, body) : await createSavedReport(body);
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setBusy(null);
    }
  };

  const dayNames = r.dayNames;

  return (
    <div className="fixed inset-0 z-[2100] grid place-items-center bg-navy-950/45 p-4" onMouseDown={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={r.title} onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100dvh-2rem)] w-[982px] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-[16px] bg-white shadow-[0_5px_12px_rgba(0,0,0,0.3)]">

        <div className="flex h-14 shrink-0 items-center gap-2 px-5" style={{ borderBottom: `1px solid ${HAIRLINE}` }}>
          <h2 className="text-[15px] font-bold text-ink">{r.title}</h2>
          <button type="button" onClick={onClose} disabled={!!busy} aria-label={t.common.close}
            className="ms-auto grid size-8 place-items-center rounded-[8px] text-ink-dim transition hover:bg-shell-2 hover:text-ink disabled:opacity-40">
            <CloseIcon className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && <p className="mb-3 rounded-[8px] bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</p>}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <label className={label}>{r.name}
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={r.namePlaceholder} className={`${field} mt-1`} />
            </label>
            <label className={label}>{r.type}
              <select value={typeId} onChange={(e) => setTypeId(Number(e.target.value))} className={`${field} mt-1`}>
                {REPORT_TYPES.map((item) => (
                  <option key={item.id} value={item.id}>{reportTypeName(item, lang)}{item.implemented ? '' : ' —'}</option>
                ))}
              </select>
            </label>
            <label className={label}>{r.format}
              <select value={format} onChange={(e) => setFormat(e.target.value as ReportFormat)} className={`${field} mt-1`}>
                {REPORT_FORMATS.map((item) => <option key={item.key} value={item.key}>{item.ar}</option>)}
              </select>
            </label>
          </div>

          {needsPeriod && (
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className={label}>{r.from}
                <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} className={`${field} mt-1`} />
              </label>
              <label className={label}>{r.to}
                <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} className={`${field} mt-1`} />
              </label>
              <div className="flex items-end">
                <button type="button" onClick={() => { setFrom(''); setTo(''); }}
                  className="h-[30px] rounded-[8px] border border-line px-3 text-[12px] text-ink-dim transition hover:bg-shell-2">
                  {r.clearPeriod}
                </button>
              </div>
            </div>
          )}

          {needsPeriod && (
            <div className="mt-3">
              <span className={label}>{r.weekdays}</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {dayNames.map((name, index) => {
                  const on = weekdays.includes(index);
                  return (
                    <button key={name} type="button"
                      onClick={() => setWeekdays((current) => (on ? current.filter((d) => d !== index) : [...current, index]))}
                      className={`h-[28px] rounded-[8px] border px-2.5 text-[12px] transition ${on ? 'border-brand bg-brand-soft text-brand-ink' : 'border-line bg-white text-ink-dim hover:bg-shell-2'}`}>
                      {name}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[11px] text-ink-dim">{r.weekdaysHint}</p>
            </div>
          )}

          <div className="mt-3 rounded-[10px] border border-line p-3">
            <span className={label}>{r.devices}</span>
            <MultiSelect options={deviceOptions} value={vehicleIds} onChange={setVehicleIds} columns={2}
              boxClassName="mt-2 grid max-h-[148px] gap-x-6 overflow-y-auto"
              searchLabel={t.share.search} selectAllLabel={r.selectAll} clearAllLabel={r.clearAll} emptyLabel={r.noVehicles} />
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className={label}>{r.speedLimit}
              <input value={speedLimit} onChange={(e) => setSpeedLimit(e.target.value.replace(/[^\d]/g, '').slice(0, 3))}
                disabled={!needsSpeed} placeholder={needsSpeed ? r.speedLimitHint : r.speedLimitNotNeeded}
                className={`${field} mt-1 disabled:bg-shell-3 disabled:text-ink-dim`} />
            </label>
            <label className="mt-5 flex items-center gap-2 text-[12px] text-ink">
              <input type="checkbox" checked={skipEmpty} onChange={(e) => setSkipEmpty(e.target.checked)} className="size-[15px]" />
              {r.skipEmpty}
            </label>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
            {[
              { key: 'stops', label: r.stops, hint: r.stopsHint },
              { key: 'meta', label: r.meta, hint: r.metaHint },
              { key: 'addresses', label: r.addresses, hint: r.addressesHint },
              { key: 'zones', label: r.zones, hint: r.zonesHint },
            ].map((item) => (
              <div key={item.key} className="rounded-[10px] border border-line bg-shell-2/40 px-3 py-2">
                <span className="block text-[12px] font-medium text-ink-dim">{item.label}</span>
                <span className="block text-[11px] text-ink-dim">{item.hint}</span>
              </div>
            ))}
          </div>

          <div className="mt-3 rounded-[10px] border border-line bg-shell-2/40 px-3 py-2">
            <span className="block text-[12px] font-medium text-ink-dim">{r.email}</span>
            <span className="block text-[11px] text-ink-dim">{r.emailHint}</span>
          </div>
        </div>

        <div className="flex h-[62px] shrink-0 items-center justify-start gap-2 px-5" style={{ borderTop: `1px solid ${HAIRLINE}` }}>
          <button type="button" onClick={() => void onGenerate()} disabled={!!busy}
            className="flex h-[34px] items-center gap-2 rounded-[8px] border px-[18px] text-[13px] font-semibold transition hover:bg-[#f2fbfe] disabled:opacity-60"
            style={{ borderColor: ACCENT, color: ACCENT }}>
            {busy === 'generate' && <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />}
            {busy === 'generate' ? r.generating : r.create}
          </button>
          <button type="button" onClick={onClose} disabled={!!busy}
            className="h-[34px] rounded-[8px] border border-line px-[18px] text-[13px] font-semibold text-[#6B7485] transition hover:bg-shell-2 disabled:opacity-40">
            {r.cancel}
          </button>
          <button type="button" onClick={() => void onSave()} disabled={!!busy}
            className="h-[34px] rounded-[8px] px-[18px] text-[13px] font-bold text-white transition hover:brightness-95 disabled:opacity-60"
            style={{ backgroundColor: ACCENT }}>
            {busy === 'save' ? t.common.loading : r.save}
          </button>
        </div>
      </div>
    </div>
  );
}
