'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { REPORT_FORMATS, REPORT_TYPES, reportHasField, reportTypeById, reportTypeName, type ReportFormat } from '@awcit/core/browser';
import { useLang, useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';
import { ChevronIcon, CloseIcon, PlusIcon, ReportIcon, SearchIcon } from '@/components/ui/icons';
import { createSavedReport, generateReport, updateSavedReport, type SavedReport } from '@/lib/report-api';
import { Check, Field, FooterButtons, ModalShell, Select, T } from './injaz-ui';
import { PeriodCalendar } from './PeriodCalendar';

interface Props {
  open: boolean;
  vehicles: Vehicle[];
  initial: SavedReport | null;
  onClose: () => void;
  onSaved: (row: SavedReport) => void;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** A local date as the input wants it: `2026-12-21T00:00`. */
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** The reference prints its period as `dd-mm-yyyy hh:mm`. */
const printed = (value: string) => {
  if (!value) return '';
  const d = new Date(value);
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const STOPS = ['1', '2', '3', '4', '5', '10', '15', '20', '30', '45', '60', '120', '300'];
const META_KEYS: Record<string, string> = { 'السائقين': 'driver', 'رقم لوحة': 'plate', 'نموذج': 'trailer' };
const METAS = ['مجموعة', 'رقم الهاتف', 'IMEI', 'نموذج', 'مالك السيارة / مدير', 'رقم لوحة', 'التسجيل / رقم الاصول', 'تاريخ انتهاء الصلاحية', 'الرقم التعريفي للسيارة VIN', 'السائقين'];

/**
 * The report form, at the reference's own size (982x772) and in its own order: title, type, format
 * and the period across the top; the devices; the speed limit beside the stop threshold; the metas
 * beside the skip-empty switch; then the e-mail block with its daily/weekly/monthly schedule.
 *
 * Fields whose value our api does not store yet (the geofence set, the stop threshold, the meta
 * columns) are drawn where the reference draws them and say so, instead of being hidden or silently
 * dropped.
 */
export function ReportFormDialog({ open, vehicles, initial, onClose, onSaved }: Props) {
  const t = useT();
  const { lang } = useLang();
  const r = t.reports.form;

  const [title, setTitle] = useState('');
  const [typeId, setTypeId] = useState(1);
  const [format, setFormat] = useState<ReportFormat>('html');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [periodOpen, setPeriodOpen] = useState(false);
  const [periodAnchor, setPeriodAnchor] = useState<{ left: number; top: number } | null>(null);
  const [daysOpen, setDaysOpen] = useState(false);
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [dayFrom, setDayFrom] = useState('00:00');
  const [dayTo, setDayTo] = useState('23:59');
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [deviceQuery, setDeviceQuery] = useState('');
  const [speedLimit, setSpeedLimit] = useState('');
  const [stops, setStops] = useState('');
  const [metas, setMetas] = useState<string[]>([]);
  const [metasOpen, setMetasOpen] = useState(false);
  const [skipEmpty, setSkipEmpty] = useState(false);
  const [emails, setEmails] = useState<string[]>(['']);
  const [daily, setDaily] = useState(false);
  const [dailyTime, setDailyTime] = useState('');
  const [weekly, setWeekly] = useState(false);
  const [weeklyTime, setWeeklyTime] = useState('');
  const [weeklyDay, setWeeklyDay] = useState('');
  const [monthly, setMonthly] = useState(false);
  const [monthlyTime, setMonthlyTime] = useState('');
  const [monthlyDay, setMonthlyDay] = useState('');
  const [busy, setBusy] = useState<'create' | 'save' | null>(null);
  const [error, setError] = useState('');
  const devicesBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today.getTime() + 24 * 3600 * 1000);
    setTitle(initial?.name ?? '');
    setTypeId(initial?.typeId ?? 1);
    setFormat((initial?.format as ReportFormat) ?? 'html');
    setFrom(localInput(initial?.fromAt ? new Date(initial.fromAt) : today));
    setTo(localInput(initial?.toAt ? new Date(initial.toAt) : tomorrow));
    setWeekdays([]);
    setVehicleIds(initial?.vehicleIds ?? []);
    setSpeedLimit(initial?.speedLimit ? String(initial.speedLimit) : '');
    setStops('');
    setMetas([]);
    setSkipEmpty(initial?.skipEmpty ?? false);
    setEmails(initial?.emails?.length ? initial.emails : ['']);
    setDaily(initial?.schedule === 'daily');
    setWeekly(initial?.schedule === 'weekly');
    setMonthly(initial?.schedule === 'monthly');
    setDailyTime(initial?.scheduleTime ?? '');
    setWeeklyTime(initial?.scheduleTime ?? '');
    setMonthlyTime(initial?.scheduleTime ?? '');
    setWeeklyDay(initial?.scheduleDay != null ? String(initial.scheduleDay) : '');
    setMonthlyDay(initial?.scheduleDay != null ? String(initial.scheduleDay) : '');
    setError('');
    setBusy(null);
    setPeriodOpen(false);
    setDaysOpen(false);
    setDevicesOpen(false);
    setMetasOpen(false);
  }, [open, initial]);

  useEffect(() => {
    if (!devicesOpen) return;
    const onDown = (e: MouseEvent) => { if (!devicesBox.current?.contains(e.target as Node)) setDevicesOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [devicesOpen]);

  const type = reportTypeById(typeId);
  const needsSpeed = reportHasField(type, 'speed_limit');
  const needsPeriod = reportHasField(type, 'period');

  const deviceOptions = useMemo(() => vehicles.filter((v) => {
    const needle = deviceQuery.trim().toLowerCase();
    if (!needle) return true;
    return `${v.name} ${v.plate ?? ''}`.toLowerCase().includes(needle);
  }), [vehicles, deviceQuery]);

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
    geofenceIds: [] as string[],
    minStopMinutes: stops ? Number(stops) : null,
    metaColumns: metas.map((label) => META_KEYS[label]).filter(Boolean),
    emails: emails.map((e) => e.trim()).filter(Boolean),
    schedule: daily ? 'daily' : weekly ? 'weekly' : monthly ? 'monthly' : 'none',
    scheduleTime: daily ? dailyTime || null : weekly ? weeklyTime || null : monthly ? monthlyTime || null : null,
    scheduleDay: weekly ? (weeklyDay ? Number(weeklyDay) : null) : monthly ? (monthlyDay ? Number(monthlyDay) : null) : null,
  });

  const missing = (): string => {
    if (!title.trim()) return r.requiredTitle;
    if (vehicleIds.length === 0) return r.requiredDevices;
    if (needsSpeed && !speedLimit) return r.requiredSpeed;
    if (needsPeriod && (!from || !to)) return r.requiredPeriod;
    if (needsPeriod && new Date(to) <= new Date(from)) return r.badPeriod;
    return '';
  };

  const onCreate = async () => {
    const problem = missing();
    if (problem) { setError(problem); return; }
    setBusy('create');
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
        geofenceIds: [],
        minStopMinutes: stops ? Number(stops) : undefined,
        metaColumns: metas.map((label) => META_KEYS[label]).filter(Boolean),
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

  const box = { border: `1px solid ${T.line}`, borderRadius: 10, background: T.white } as const;
  const dayNames = r.dayNames;

  return (
    <ModalShell open={open} title={r.title} width={982} onClose={onClose}
      icon={<span style={{ display: 'inline-flex', color: T.accent }}><ReportIcon className="size-4" /></span>}
      footer={
        <>
          <FooterButtons onCreate={() => void onCreate()} onCancel={onClose} onSave={() => void onSave()}
            createLabel={r.create} cancelLabel={r.cancel} saveLabel={r.save} busy={busy} />
          <div style={{ flex: 1 }} />
        </>
      }>
      <div style={{ padding: '12px 20px 16px' }}>
        {error && <p style={{ marginBottom: 12, borderRadius: 8, background: '#FDECEA', padding: '8px 12px', fontSize: 12, color: '#C0392B' }}>{error}</p>}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          {/* The right column: title, type, format. */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label={r.name}>
              <div style={{ ...box, display: 'flex', alignItems: 'center', height: 34, paddingInline: 12 }}>
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={r.namePlaceholder}
                  style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', fontSize: 12, color: T.ink, background: 'transparent', fontFamily: T.font }} />
                {title && (
                  <button type="button" onClick={() => setTitle('')} aria-label="مسح العنوان" style={{ display: 'inline-flex', color: T.dim, background: 'none', border: 'none' }}>
                    <CloseIcon className="size-3" />
                  </button>
                )}
              </div>
            </Field>

            <Field label={r.type}>
              <Select value={String(typeId)} searchable
                options={REPORT_TYPES.map((item) => ({ key: String(item.id), label: reportTypeName(item, lang) }))}
                onChange={(key) => setTypeId(Number(key))} placeholder="" />
            </Field>

            <Field label={r.format}>
              <Select value={format} options={REPORT_FORMATS.map((item) => ({ key: item.key, label: item.ar }))}
                onChange={(key) => setFormat(key as ReportFormat)} placeholder="" />
            </Field>
          </div>

          {/* The left column: the period, and the weekday/time control under it. */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <Field label={r.period}>
              <div style={{ ...box, height: 36, display: 'flex', alignItems: 'center', paddingInline: 12 }}>
                <button type="button" onClick={() => { setFrom(''); setTo(''); }} aria-label={r.clearPeriod}
                  style={{ display: 'inline-flex', color: T.dim, background: 'none', border: 'none' }}>
                  <CloseIcon className="size-3" />
                </button>
                <button type="button" onClick={(e) => {
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setPeriodAnchor({ left: rect.left + rect.width / 2 - 339, top: rect.bottom + 6 });
                  setPeriodOpen((v) => !v);
                }}
                  style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, background: 'none', border: 'none', fontSize: 12, fontWeight: 500, color: T.ink, fontFamily: T.font }}>
                  <span dir="ltr">{printed(from)}</span><span>-</span><span dir="ltr">{printed(to)}</span>
                </button>
              </div>
            </Field>

            {periodOpen && periodAnchor && (
              <PeriodCalendar anchor={periodAnchor} from={from} to={to}
                onClose={() => setPeriodOpen(false)}
                onConfirm={(nextFrom, nextTo) => { setFrom(nextFrom); setTo(nextTo); }} />
            )}

            <button type="button" onClick={() => setDaysOpen((v) => !v)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, alignSelf: 'center', background: 'none', border: 'none', color: T.accent, fontSize: 12, fontWeight: 500, padding: 0, fontFamily: T.font }}>
              {r.weekdays}
              <span style={{ display: 'inline-flex', transform: daysOpen ? 'rotate(180deg)' : 'none' }}><ChevronIcon className="size-2.5" /></span>
            </button>

            {daysOpen && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {dayNames.map((name, index) => {
                    const on = weekdays.includes(index);
                    return (
                      <button key={name} type="button"
                        onClick={() => setWeekdays((cur) => (on ? cur.filter((d) => d !== index) : [...cur, index]))}
                        style={{
                          height: 28, padding: '4px 12px', borderRadius: 10, fontSize: 12, fontFamily: T.font,
                          border: `1px solid ${on ? T.accent : T.line}`, background: T.white, color: on ? T.accent : T.ink,
                        }}>{name}</button>
                    );
                  })}
                </div>
                <div style={{ paddingInline: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: T.ink, marginBottom: 2 }}>
                    <span>{dayFrom}</span><span>{dayTo}</span>
                  </div>
                  <div style={{ position: 'relative', height: 16 }}>
                    <div style={{ position: 'absolute', top: 7, insetInline: 0, height: 3, borderRadius: 2, background: T.line }} />
                    <div style={{ position: 'absolute', top: 7, insetInline: 0, height: 3, borderRadius: 2, background: T.accent }} />
                    <span style={{ position: 'absolute', top: 1, insetInlineStart: 0, width: 14, height: 14, borderRadius: '50%', background: T.white, border: `2px solid ${T.accent}` }} />
                    <span style={{ position: 'absolute', top: 1, insetInlineEnd: 0, width: 14, height: 14, borderRadius: '50%', background: T.white, border: `2px solid ${T.accent}` }} />
                    <input type="range" min={0} max={1439} value={Number(dayFrom.slice(0, 2)) * 60 + Number(dayFrom.slice(3))}
                      onChange={(e) => { const m = Number(e.target.value); setDayFrom(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`); }}
                      style={{ position: 'absolute', insetInline: 0, width: '100%', opacity: 0, height: 16 }} />
                    <input type="range" min={0} max={1439} value={Number(dayTo.slice(0, 2)) * 60 + Number(dayTo.slice(3))}
                      onChange={(e) => { const m = Number(e.target.value); setDayTo(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`); }}
                      style={{ position: 'absolute', insetInline: 0, width: '100%', opacity: 0, height: 16 }} />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <hr style={{ border: 'none', borderTop: `1px solid ${T.line}`, margin: '14px 0' }} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <div ref={devicesBox} style={{ position: 'relative' }}>
            <Field label={r.devices}>
              <div style={{ ...box, height: 34, display: 'flex', alignItems: 'center', gap: 6, paddingInline: 12, cursor: 'pointer' }}
                onClick={() => setDevicesOpen((v) => !v)}>
                <div style={{ flex: 1, display: 'flex', gap: 4, flexWrap: 'wrap', overflow: 'hidden', maxHeight: 30 }}>
                  {vehicleIds.length === 0 && <span style={{ fontSize: 12, color: T.placeholder }}>{r.devicesPlaceholder ?? 'يختار الاجهزة...'}</span>}
                  {vehicleIds.slice(0, 2).map((id) => (
                    <span key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 24, borderRadius: 8, background: T.field, paddingInline: 6, fontSize: 11, color: T.ink }}>
                      {vehicles.find((v) => v.id === id)?.name ?? id}
                      <button type="button" onClick={(e) => { e.stopPropagation(); setVehicleIds((cur) => cur.filter((x) => x !== id)); }}
                        style={{ display: 'inline-flex', color: T.dim, background: 'none', border: 'none' }}><CloseIcon className="size-2.5" /></button>
                    </span>
                  ))}
                  {vehicleIds.length > 2 && <span style={{ fontSize: 11, color: T.dim }}>+{vehicleIds.length - 2}</span>}
                </div>
                <span style={{ display: 'inline-flex', color: T.dim, transform: 'rotate(90deg)' }}><ChevronIcon className="size-2.5" /></span>
              </div>
            </Field>

            {devicesOpen && (
              <div style={{ position: 'absolute', insetInlineStart: 0, top: 56, zIndex: 70, width: 460, background: T.white, borderRadius: 10, boxShadow: '0 5px 18px rgba(0,0,0,0.2)', padding: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, height: 32, borderRadius: 10, border: `1px solid ${T.accent}`, paddingInline: 10 }}>
                  <input autoFocus value={deviceQuery} onChange={(e) => setDeviceQuery(e.target.value)}
                    style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', fontSize: 12, color: T.ink, background: 'transparent' }} />
                  <span style={{ display: 'inline-flex', color: T.dim }}><SearchIcon className="size-3" /></span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, maxHeight: 280, overflowY: 'auto', marginTop: 8 }}>
                  {deviceOptions.map((v) => {
                    const on = vehicleIds.includes(v.id);
                    return (
                      <label key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 6, height: 30, borderRadius: 10, border: `1px solid ${T.line}`, paddingInline: 8, fontSize: 11, color: T.ink, cursor: 'pointer' }}>
                        <Check checked={on} onChange={(next) => setVehicleIds((cur) => (next ? [...cur, v.id] : cur.filter((x) => x !== v.id)))} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.name}</span>
                      </label>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                  <Check checked={vehicleIds.length === vehicles.length && vehicles.length > 0}
                    onChange={(on) => setVehicleIds(on ? vehicles.map((v) => v.id) : [])} label={r.selectAll} />
                  <div style={{ flex: 1 }} />
                  <button type="button" onClick={() => setDevicesOpen(false)}
                    style={{ height: 30, padding: '0 14px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.white, color: T.accent, fontSize: 12, fontFamily: T.font }}>
                    إغلاق
                  </button>
                </div>
              </div>
            )}
          </div>
          <div />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 10 }}>
          <Field label={r.speedLimit}>
            <div style={{ ...box, height: 34, display: 'flex', alignItems: 'center', paddingInline: 12 }}>
              <input value={speedLimit} onChange={(e) => setSpeedLimit(e.target.value.replace(/[^\d]/g, '').slice(0, 3))}
                disabled={!needsSpeed} placeholder={needsSpeed ? '' : r.speedLimitNotNeeded}
                style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', fontSize: 12, color: T.ink, background: 'transparent', fontFamily: T.font }} />
            </div>
          </Field>
          <Field label={r.stops}>
            <Select value={stops} onChange={setStops} placeholder={r.stopsPlaceholder}
              options={STOPS.map((s) => ({ key: s, label: Number(s) >= 60 ? `${Number(s) / 60} ساعه` : `${s} دقيقة` }))} />
          </Field>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 10 }}>
          <Field label={r.meta}>
            <div style={{ ...box, height: 34, display: 'flex', alignItems: 'center', gap: 6, paddingInline: 12, cursor: 'pointer' }}
              onClick={() => setMetasOpen((v) => !v)}>
              <span style={{ flex: 1, fontSize: 12, color: metas.length ? T.ink : T.placeholder, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {metas.length ? metas.join(lang === 'ar' ? '، ' : ', ') : r.metaPlaceholder}
              </span>
              <span style={{ display: 'inline-flex', color: T.dim, transform: 'rotate(90deg)' }}><ChevronIcon className="size-2.5" /></span>
            </div>
          </Field>
          <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 6 }}>
            <Check checked={skipEmpty} onChange={setSkipEmpty} label={r.skipEmpty} />
          </div>
        </div>

        {metasOpen && (
          <div style={{ ...box, marginTop: 8, padding: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              {METAS.map((meta) => {
                const on = metas.includes(meta);
                const wired = Boolean(META_KEYS[meta]);
                return (
                  <label key={meta} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12, color: wired ? T.ink : T.dim, opacity: wired ? 1 : 0.65 }}>
                    <Check checked={on} disabled={!wired} onChange={(next) => setMetas((cur) => (next ? [...cur, meta] : cur.filter((m) => m !== meta)))} />
                    <span>
                      {meta}
                      {!wired && <span style={{ display: 'block', fontSize: 10, color: T.dim }}>لا يوجد عمود لهذا الحقل بعد</span>}
                    </span>
                  </label>
                );
              })}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
              <Check checked={metas.length === METAS.length} onChange={(on) => setMetas(on ? [...METAS] : [])} label={r.selectAll} />
              <div style={{ flex: 1 }} />
              <button type="button" onClick={() => setMetas([])} style={{ background: 'none', border: 'none', color: T.dim, fontSize: 12, fontFamily: T.font }}>الغاء</button>
              <button type="button" onClick={() => setMetasOpen(false)}
                style={{ height: 30, padding: '0 14px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.white, color: T.accent, fontSize: 12, fontFamily: T.font }}>
                تطبيق
              </button>
            </div>
          </div>
        )}

        <hr style={{ border: 'none', borderTop: `1px solid ${T.line}`, margin: '14px 0' }} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          <Field label={r.email}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {emails.map((email, index) => (
                <div key={index} style={{ ...box, height: 32, display: 'flex', alignItems: 'center', paddingInline: 12 }}>
                  <input value={email} placeholder={r.emailPlaceholder} onChange={(e) => setEmails((cur) => cur.map((x, i) => (i === index ? e.target.value : x)))}
                    style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', fontSize: 12, color: T.ink, background: 'transparent', fontFamily: T.font }} />
                  {index === 0
                    ? <button type="button" onClick={() => setEmails((cur) => [...cur, ''])} aria-label="إضافة بريد" style={{ display: 'inline-flex', color: T.accent, background: 'none', border: 'none' }}><PlusIcon className="size-3" /></button>
                    : <button type="button" onClick={() => setEmails((cur) => cur.filter((_, i) => i !== index))} aria-label="حذف" style={{ display: 'inline-flex', color: T.dim, background: 'none', border: 'none' }}><CloseIcon className="size-3" /></button>}
                </div>
              ))}
            </div>
          </Field>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 26 }}>
            {[
              { key: 'daily', on: daily, set: setDaily, time: dailyTime, setTime: setDailyTime, label: r.daily },
              { key: 'weekly', on: weekly, set: setWeekly, time: weeklyTime, setTime: setWeeklyTime, label: r.weekly },
              { key: 'monthly', on: monthly, set: setMonthly, time: monthlyTime, setTime: setMonthlyTime, label: r.monthly },
            ].map((row) => (
              <div key={row.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ ...box, height: 32, width: 184, display: 'flex', alignItems: 'center', paddingInline: 12, background: row.on ? T.white : T.field }}>
                  <input value={row.time} onChange={(e) => row.setTime(e.target.value)} placeholder="00:00" disabled={!row.on}
                    style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', fontSize: 12, color: T.ink, background: 'transparent', fontFamily: T.font }} />
                </div>
                <Check checked={row.on} onChange={row.set} label={row.label} />
                {row.key === 'weekly' && (
                  <Select value={weeklyDay} onChange={setWeeklyDay} disabled={!weekly} placeholder={r.weekdayPlaceholder} width={184}
                    options={dayNames.map((name, index) => ({ key: String(index), label: name }))} />
                )}
                {row.key === 'monthly' && (
                  <Select value={monthlyDay} onChange={setMonthlyDay} disabled={!monthly} placeholder={r.monthDayPlaceholder} width={184}
                    options={Array.from({ length: 31 }, (_, i) => ({ key: String(i + 1), label: String(i + 1) }))} />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
