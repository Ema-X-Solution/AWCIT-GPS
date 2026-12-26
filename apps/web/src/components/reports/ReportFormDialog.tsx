'use client';
import { APP_TIME_ZONE, fromZone, zoneParts } from '@/lib/time-zone';
import { useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { REPORT_FORMATS, REPORT_TYPES, reportHasField, reportTypeById, reportTypeName, type ReportFormat } from '@awcit/core/browser';
import { useLang, useT } from '@/lib/i18n';
import { Vehicle } from '@/lib/types';
import { ChevronIcon, CloseIcon, PlusIcon, ReportIcon, SearchIcon } from '@/components/ui/icons';
import { createSavedReport, generateReport, updateSavedReport, type SavedReport } from '@/lib/report-api';
import { Check, Field, FooterButtons, ModalShell, Select, T } from './injaz-ui';
import { PeriodCalendar } from './PeriodCalendar';
import { readError, useZodForm, type FieldPath } from '@/components/ui/form';
import { apiErrorMessage } from '@/lib/api-error';

interface Props {
  open: boolean;
  vehicles: Vehicle[];
  initial: SavedReport | null;
  onClose: () => void;
  onSaved: (row: SavedReport) => void;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** A date as the input wants it, read on the platform's clock: `2026-12-21T00:00`. */
const localInput = (d: Date) => {
  const p = zoneParts(d);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
};
/** A value from the period input, read as the platform's wall clock and turned into an instant. */
export const instant = (value: string): string | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return undefined;
  return fromZone(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])).toISOString();
};

/** The reference prints its period as `dd-mm-yyyy hh:mm`. */
const printed = (value: string) => {
  if (!value) return '';
  // `value` is a wall-clock string (`2026-12-25T00:00`), not an instant: reading it back with
  // `new Date()` would reinterpret it in the device's zone. Its own digits are already Riyadh's.
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return value;
  return `${m[3]}-${m[2]}-${m[1]} ${m[4]}:${m[5]}`;
};

const STOPS = ['1', '2', '3', '4', '5', '10', '15', '20', '30', '45', '60', '120', '300'];
const META_KEYS: Record<string, string> = { 'السائقين': 'driver', 'رقم لوحة': 'plate', 'نموذج': 'trailer' };
const METAS = ['مجموعة', 'رقم الهاتف', 'IMEI', 'نموذج', 'مالك السيارة / مدير', 'رقم لوحة', 'التسجيل / رقم الاصول', 'تاريخ انتهاء الصلاحية', 'الرقم التعريفي للسيارة VIN', 'السائقين'];

/** The form's values, as one shape. */
interface ReportForm {
  title: string; typeId: number; format: ReportFormat; from: string; to: string;
  weekdays: number[]; dayFrom: string; dayTo: string;
  vehicleIds: string[]; speedLimit: string; stops: string; metas: string[]; skipEmpty: boolean;
  emails: string[]; daily: boolean; dailyTime: string; weekly: boolean; weeklyTime: string; weeklyDay: string;
  monthly: boolean; monthlyTime: string; monthlyDay: string;
}

/** The five refusals, in the order the screen has always made them. */
const ISSUE_ORDER = ['title', 'vehicleIds', 'speedLimit', 'from', 'to'];

/** The first message the resolver produced, so the dialog keeps its one line instead of five. */
function firstIssue(errors: unknown): string {
  for (const key of ISSUE_ORDER) {
    const message = readError(errors, key);
    if (message) return message;
  }
  // A field the five above do not name can still refuse the form. Before this, that refusal set the
  // error line to an empty string: the save did nothing, said nothing, and never reached the api.
  const anyMessage = (node: unknown): string | undefined => {
    if (!node || typeof node !== 'object') return undefined;
    const message = (node as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
    for (const value of Object.values(node as Record<string, unknown>)) {
      const found = anyMessage(value);
      if (found) return found;
    }
    return undefined;
  };
  return anyMessage(errors) ?? '';
}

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

  // View state only: what is open, what was typed in the device search, and which button is spinning.
  const [periodOpen, setPeriodOpen] = useState(false);
  const [periodAnchor, setPeriodAnchor] = useState<{ left: number; top: number } | null>(null);
  const [daysOpen, setDaysOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [deviceQuery, setDeviceQuery] = useState('');
  const [metasOpen, setMetasOpen] = useState(false);
  const [busy, setBusy] = useState<'create' | 'save' | null>(null);
  const [error, setError] = useState('');

  /**
   * The report itself is one store. The five rules the screen already enforced are the schema's, and
   * they read the draft's own type, so changing the report type changes what is required without the
   * schema being rebuilt from outside.
   */
  const rules = useMemo(() => z.object({
    // `format` carries the shared union rather than `string`: the picker only offers REPORT_FORMATS, and
    // the report payload is typed by that union, so the store has to hold the type it hands over.
    title: z.string(), typeId: z.number(), format: z.custom<ReportFormat>(), from: z.string(), to: z.string(),
    weekdays: z.array(z.number()), dayFrom: z.string(), dayTo: z.string(),
    vehicleIds: z.array(z.string()), speedLimit: z.string(), stops: z.string(),
    metas: z.array(z.string()), skipEmpty: z.boolean(),
    emails: z.array(z.string()), daily: z.boolean(), dailyTime: z.string(),
    weekly: z.boolean(), weeklyTime: z.string(), weeklyDay: z.string(),
    monthly: z.boolean(), monthlyTime: z.string(), monthlyDay: z.string(),
  }).superRefine((draft, ctx) => {
    const kind = reportTypeById(draft.typeId);
    if (!draft.title.trim()) ctx.addIssue({ code: 'custom', path: ['title'], message: r.requiredTitle });
    if (draft.vehicleIds.length === 0) ctx.addIssue({ code: 'custom', path: ['vehicleIds'], message: r.requiredDevices });
    if (reportHasField(kind, 'speed_limit') && !draft.speedLimit) ctx.addIssue({ code: 'custom', path: ['speedLimit'], message: r.requiredSpeed });
    if (reportHasField(kind, 'period') && (!draft.from || !draft.to)) ctx.addIssue({ code: 'custom', path: ['from'], message: r.requiredPeriod });
    if (reportHasField(kind, 'period') && draft.from && draft.to && new Date(draft.to) <= new Date(draft.from)) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: r.badPeriod });
    }
  }), [r]);

  // The values type comes from the schema, named explicitly: the empty arrays in the defaults would
  // otherwise be inferred as `never[]`, and no device, weekday, meta or e-mail could be added.
  type ReportValues = z.infer<typeof rules>;
  const form = useZodForm<ReportValues>(rules, {
    defaultValues: {
      title: '', typeId: 1, format: 'html', from: '', to: '', weekdays: [], dayFrom: '00:00', dayTo: '23:59',
      vehicleIds: [], speedLimit: '', stops: '', metas: [], skipEmpty: false, emails: [''], daily: false, dailyTime: '',
      weekly: false, weeklyTime: '', weeklyDay: '', monthly: false, monthlyTime: '', monthlyDay: '',
    },
  });
  const { setValue, getValues, watch, reset, handleSubmit, formState } = form;
  const values = watch();

  /** One writer per field, under the name the screen already used, so the controls stay untouched. */
  const write = <K extends keyof ReportForm>(key: K) =>
    (next: ReportForm[K] | ((cur: ReportForm[K]) => ReportForm[K])) => {
      const current = getValues(key as FieldPath<ReportForm>) as ReportForm[K];
      const value = typeof next === 'function' ? (next as (cur: ReportForm[K]) => ReportForm[K])(current) : next;
      setValue(key as FieldPath<ReportForm>, value as never, { shouldDirty: true });
    };

  const setTitle = write('title');
  const setTypeId = write('typeId');
  const setFormat = write('format');
  const setFrom = write('from');
  const setTo = write('to');
  const setWeekdays = write('weekdays');
  const setDayFrom = write('dayFrom');
  const setDayTo = write('dayTo');
  const setVehicleIds = write('vehicleIds');
  const setSpeedLimit = write('speedLimit');
  const setStops = write('stops');
  const setMetas = write('metas');
  const setSkipEmpty = write('skipEmpty');
  const setEmails = write('emails');
  const setDaily = write('daily');
  const setDailyTime = write('dailyTime');
  const setWeekly = write('weekly');
  const setWeeklyTime = write('weeklyTime');
  const setWeeklyDay = write('weeklyDay');
  const setMonthly = write('monthly');
  const setMonthlyTime = write('monthlyTime');
  const setMonthlyDay = write('monthlyDay');

  const title = values.title;
  const typeId = values.typeId;
  const format = values.format as ReportFormat;
  const from = values.from;
  const to = values.to;
  const weekdays = values.weekdays;
  const dayFrom = values.dayFrom;
  const dayTo = values.dayTo;
  const vehicleIds = values.vehicleIds;
  const speedLimit = values.speedLimit;
  const stops = values.stops;
  const metas = values.metas;
  const skipEmpty = values.skipEmpty;
  const emails = values.emails;
  const daily = values.daily;
  const dailyTime = values.dailyTime;
  const weekly = values.weekly;
  const weeklyTime = values.weeklyTime;
  const weeklyDay = values.weeklyDay;
  const monthly = values.monthly;
  const monthlyTime = values.monthlyTime;
  const monthlyDay = values.monthlyDay;
  const devicesBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    // Midnight on the platform's clock, not the machine's: the report's day is Riyadh's.
    const now = new Date();
    const p = zoneParts(now);
    const today = fromZone(p.year, p.month, p.day, 0, 0);
    const tomorrow = new Date(today.getTime() + 24 * 3600 * 1000);
    reset({
      title: initial?.name ?? '',
      typeId: initial?.typeId ?? 1,
      format: (initial?.format as ReportFormat) ?? 'html',
      from: localInput(initial?.fromAt ? new Date(initial.fromAt) : today),
      to: localInput(initial?.toAt ? new Date(initial.toAt) : tomorrow),
      weekdays: [],
      vehicleIds: initial?.vehicleIds ?? [],
      speedLimit: initial?.speedLimit ? String(initial.speedLimit) : '',
      stops: '',
      metas: [],
      skipEmpty: initial?.skipEmpty ?? false,
      emails: initial?.emails?.length ? initial.emails : [''],
      daily: initial?.schedule === 'daily',
      weekly: initial?.schedule === 'weekly',
      monthly: initial?.schedule === 'monthly',
      dailyTime: initial?.scheduleTime ?? '',
      weeklyTime: initial?.scheduleTime ?? '',
      monthlyTime: initial?.scheduleTime ?? '',
      weeklyDay: initial?.scheduleDay != null ? String(initial.scheduleDay) : '',
      monthlyDay: initial?.scheduleDay != null ? String(initial.scheduleDay) : '',
      // reset() replaces the whole store, so a field left out here comes back undefined and the schema
      // refuses the save. These two are not on the screen yet; they still have to be reset with a value.
      dayFrom: '00:00',
      dayTo: '23:59',
    });
    setError('');
    setBusy(null);
    setPeriodOpen(false);
    setDaysOpen(false);
    setDevicesOpen(false);
    setMetasOpen(false);
  }, [open, initial, reset]);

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

  /** The body the api takes, built from the store's values rather than from a copy of them. */
  const payload = (v: ReportForm) => ({
    name: v.title.trim(),
    typeId: v.typeId,
    format: v.format as ReportFormat,
    fromAt: v.from ? instant(v.from) ?? null : null,
    toAt: v.to ? instant(v.to) ?? null : null,
    vehicleIds: v.vehicleIds,
    speedLimit: needsSpeed && v.speedLimit ? Number(v.speedLimit) : null,
    skipEmpty: v.skipEmpty,
    addresses: true,
    zonesInstead: false,
    geofenceIds: [] as string[],
    minStopMinutes: v.stops ? Number(v.stops) : null,
    metaColumns: v.metas.map((label) => META_KEYS[label]).filter(Boolean),
    emails: v.emails.map((e) => e.trim()).filter(Boolean),
    schedule: v.daily ? 'daily' : v.weekly ? 'weekly' : v.monthly ? 'monthly' : 'none',
    scheduleTime: v.daily ? v.dailyTime || null : v.weekly ? v.weeklyTime || null : v.monthly ? v.monthlyTime || null : null,
    scheduleDay: v.weekly ? (v.weeklyDay ? Number(v.weeklyDay) : null) : v.monthly ? (v.monthlyDay ? Number(v.monthlyDay) : null) : null,
  });

  /** A refused save says the same one sentence it always did, in the same order. */
  const refused = (errors: unknown) => setError(firstIssue(errors));

  const onCreate = handleSubmit(async (v) => {
    setBusy('create');
    setError('');
    try {
      await generateReport({
        typeId: v.typeId,
        format: v.format as ReportFormat,
        from: needsPeriod && v.from ? instant(v.from) : undefined,
        to: needsPeriod && v.to ? instant(v.to) : undefined,
        vehicleIds: v.vehicleIds,
        speedLimit: needsSpeed && v.speedLimit ? Number(v.speedLimit) : undefined,
        skipEmpty: v.skipEmpty,
        weekdays: v.weekdays,
        geofenceIds: [],
        minStopMinutes: v.stops ? Number(v.stops) : undefined,
        metaColumns: v.metas.map((label) => META_KEYS[label]).filter(Boolean),
        lang: lang === 'ar' ? 'ar' : 'en',
        tz: APP_TIME_ZONE,
        title: v.title.trim(),
        savedReportId: initial?.id,
      });
    } catch (e) {
      setError(apiErrorMessage(e, t));
    } finally {
      setBusy(null);
    }
  }, refused);

  const onSave = handleSubmit(async (v) => {
    setBusy('save');
    setError('');
    try {
      const body = payload(v);
      const saved = initial ? await updateSavedReport(initial.id, body) : await createSavedReport(body);
      onSaved(saved);
    } catch (e) {
      setError(apiErrorMessage(e, t));
    } finally {
      setBusy(null);
    }
  }, refused);

  const box = { border: `1px solid ${T.line}`, borderRadius: 10, background: T.white } as const;
  const dayNames = r.dayNames;

  return (
    <ModalShell open={open} title={r.title} width={982} onClose={onClose}
      icon={<span style={{ display: 'inline-flex', color: T.accent }}><ReportIcon className="size-4" /></span>}
      footer={
        <>
          <FooterButtons onCreate={() => void onCreate()} onCancel={onClose} onSave={() => void onSave()}
            createLabel={r.create} cancelLabel={r.cancel} saveLabel={r.save} busy={formState.isSubmitting ? busy : null} />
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
            <p style={{ margin: '6px 0 0', fontSize: 11, color: T.dim }}>{r.emailHint}</p>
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
