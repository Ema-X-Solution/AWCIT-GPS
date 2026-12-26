'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { APP_TIME_ZONE, fromZone, zoneParts } from '@/lib/time-zone';
import { CommandDevice, CommandKind, PhotoSide, previewPayload, Recurrence, ScheduleRow } from '@/lib/commands';
import { Check, FooterButtons, ModalShell, T } from '@/components/reports/injaz-ui';
import { CheckIcon, ChevronIcon, ClockIcon } from '@/components/ui/icons';
import { Field, KINDS, Radio, boxStyle, kindLabel, panelStyle } from './form-bits';
import { DevicePicker } from './DevicePicker';
import { useZodForm } from '@/components/ui/form';
import { apiErrorMessage } from '@/lib/api-error';

interface Props {
  open: boolean;
  devices: CommandDevice[];
  onClose: () => void;
  /** Saved: the table reloads and shows the new row. */
  onSaved: (row: ScheduleRow) => void;
}

/**
 * `datetime-local` wants `yyyy-MM-ddTHH:mm` as wall-clock digits.
 *
 * Those digits are the platform's clock, not the operator's device: the schedule is stored with
 * `timezone: APP_TIME_ZONE`, so a field that showed the device's clock would send a different moment
 * from the one the operator read - three hours out on a phone in Cairo, an hour out in Dubai.
 */
export function localInput(ms: number): string {
  const p = zoneParts(new Date(ms));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** The instant a wall-clock field names, read on the platform's clock. */
export function whenInstant(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return new Date(value).toISOString();
  return fromZone(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])).toISOString();
}

/**
 * «إضافة الجدول الزمني», drawn as the reference draws it: one screen, two columns.
 *
 * The right column is the same three questions the send dialog asks (channel, whether to wait for a
 * device that is away, which devices); the left column is when. The kind and its text sit under the
 * devices, because a schedule with no command is not a schedule.
 *
 * The command is frozen on the row when it is saved: the operator sees the exact string that will travel,
 * here, before it is stored, and the api sends that string and nothing else when the time comes.
 */
export function ScheduleDialog({ open, devices, onClose, onSaved }: Props) {
  const t = useT();
  const c = t.commands;
  // The schedule's values live in one store: the command on the right column and the rule on the left.
  const schema = z.object({
    deviceIds: z.array(z.string()),
    kind: z.enum(['custom', 'photo']),
    text: z.string(),
    side: z.enum(['front', 'both']),
    autoSend: z.boolean(),
    when: z.string(),
    recurrence: z.enum(['exact', 'hourly', 'daily', 'weekly', 'monthly']),
    // The block the chosen rule reads. Kept for all five at once, so switching between them does not
    // lose what the operator already typed.
    minute: z.number(),
    time: z.string(),
    day: z.number(),
    week: z.array(z.object({ on: z.boolean(), time: z.string() })),
  });
  const blankWeek = () => Array.from({ length: 7 }, () => ({ on: false, time: '08:00' }));
  // The values type comes from the schema, named explicitly: the empty `deviceIds` literal would
  // otherwise be inferred as `never[]` and no device could ever be added to a schedule.
  type ScheduleValues = z.infer<typeof schema>;
  const form = useZodForm<ScheduleValues>(schema, {
    defaultValues: {
      deviceIds: [], kind: 'custom', text: '', side: 'front', autoSend: true,
      // A quarter of an hour from now, rounded to the minute: far enough to finish the form, near
      // enough that the operator usually only adjusts it.
      when: localInput(Date.now() + 15 * 60_000),
      recurrence: 'exact',
      minute: zoneParts(new Date()).minute || 1, time: '08:00', day: 1, week: blankWeek(),
    },
  });
  const { setValue, watch, reset, handleSubmit, formState } = form;
  const values = watch();
  const picked = values.deviceIds;
  const kind = values.kind;
  const text = values.text;
  const side = values.side;
  const when = values.when;
  const recurrence = values.recurrence;
  const minute = values.minute;
  const time = values.time;
  const day = values.day;
  const week = values.week;
  const [kindOpen, setKindOpen] = useState(false);
  const [error, setError] = useState('');
  const kindBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    reset({
      deviceIds: [], kind: 'custom', text: '', side: 'front', autoSend: true,
      when: localInput(Date.now() + 15 * 60_000), recurrence: 'exact',
      minute: zoneParts(new Date()).minute || 1, time: '08:00', day: 1, week: blankWeek(),
    });
    setKindOpen(false);
    setError('');
  }, [open, reset]);

  useEffect(() => {
    if (!kindOpen) return;
    const onDown = (e: MouseEvent) => { if (!kindBox.current?.contains(e.target as Node)) setKindOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [kindOpen]);

  const payload = previewPayload(kind, text, side);
  const weekPicked = week.some((d) => d.on);
  const ruleFilled = recurrence === 'exact'
    ? when !== ''
    : recurrence === 'hourly'
      ? minute >= 1 && minute <= 59
      : recurrence === 'weekly'
        ? weekPicked
        : true;
  const canSave = picked.length > 0 && ruleFilled && (kind === 'photo' || payload.length > 0);

  const save = handleSubmit(async (values) => {
    setError('');
    try {
      const answer = await api<{ row: ScheduleRow }>('/commands/schedules', {
        method: 'POST',
        body: JSON.stringify({
          deviceIds: values.deviceIds,
          kind: values.kind,
          text: values.kind === 'custom' ? values.text : undefined,
          side: values.kind === 'photo' ? values.side : undefined,
          queueWhenOffline: values.autoSend,
          recurrence: values.recurrence,
          // «الوقت بالضبط» is one instant, built from the screen's own clock. The other four are wall-clock
          // times, so they travel with the zone they were written in and the api works out the first one.
          ...(values.recurrence === 'exact' ? { runAt: whenInstant(values.when) } : {}),
          ...(values.recurrence === 'hourly' ? { minute: values.minute } : {}),
          ...(values.recurrence === 'daily' ? { time: values.time } : {}),
          ...(values.recurrence === 'monthly' ? { time: values.time, day: values.day } : {}),
          ...(values.recurrence === 'weekly'
            ? { days: values.week.flatMap((d, index) => (d.on ? [{ day: index, time: d.time }] : [])) }
            : {}),
          timezone: APP_TIME_ZONE,
        }),
      });
      onSaved(answer.row);
    } catch (e) {
      setError(apiErrorMessage(e, t));
    }
  });

  return (
    <ModalShell open={open} title={c.scheduleTitle} width={900} onClose={onClose}
      icon={<span style={{ display: 'inline-flex', color: T.accent }}><ClockIcon className="size-4" /></span>}
      footer={(
        <FooterButtons onCancel={onClose} onSave={() => void save()} cancelLabel={c.cancel} saveLabel={c.save}
          busy={formState.isSubmitting ? 'save' : null} disabled={!canSave} />
      )}>
      <div style={{ padding: 16, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        {/* The right column in Arabic, the first in the DOM: channel, waiting, devices. */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Field label={c.connection}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
              <Radio checked label={c.gprsFull} onChange={() => undefined} />
              <Radio checked={false} disabled label={c.sms} onChange={() => undefined} />
            </div>
          </Field>

          <Check checked={values.autoSend} onChange={(next) => setValue('autoSend', next, { shouldDirty: true })} label={c.autoSend} />

          <Field label={c.devices}>
            <DevicePicker devices={devices} picked={picked} onChange={(next) => setValue('deviceIds', next, { shouldDirty: true })} testId="schedule-devices-box" />
          </Field>

          {picked.length > 0 && (
          <>
          <Field label={c.kind}>
            <div ref={kindBox} style={{ position: 'relative' }}>
              <button type="button" data-testid="schedule-kind-box" onClick={() => setKindOpen((o) => !o)} aria-expanded={kindOpen}
                style={{ ...boxStyle, display: 'flex', alignItems: 'center', gap: 6, textAlign: 'start' }}>
                <span style={{ flex: 1, color: T.ink }}>{kindLabel(c, kind)}</span>
                <ChevronIcon className="size-3" />
              </button>
              {kindOpen && (
                <div style={panelStyle} data-testid="schedule-kind-panel">
                  {KINDS.map((option) => (
                    <button key={option.key} type="button" disabled={option.soon} data-testid={`schedule-kind-${option.key}`}
                      onClick={() => { if (option.soon) return; setValue('kind', option.key as CommandKind, { shouldDirty: true }); setKindOpen(false); }}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 30, paddingInline: 10,
                        fontSize: 12, textAlign: 'start', color: option.soon ? T.muted : T.ink,
                        cursor: option.soon ? 'not-allowed' : 'pointer',
                      }}>
                      <span style={{ flex: 1 }}>{kindLabel(c, option.key)}</span>
                      {option.soon && <span style={{ fontSize: 10, color: T.muted }}>{t.nav.soon}</span>}
                      {kind === option.key && !option.soon && <CheckIcon className="size-3" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Field>

          {kind === 'custom' ? (
            <Field label={c.text}>
              <textarea value={text} onChange={(e) => setValue('text', e.target.value, { shouldDirty: true })} placeholder={c.textPlaceholder}
                data-testid="schedule-text" rows={2}
                style={{ ...boxStyle, height: 'auto', paddingBlock: 8, resize: 'vertical', fontFamily: 'monospace', direction: 'ltr' }} />
            </Field>
          ) : (
            <Field label={c.camera}>
              <div style={{ display: 'flex', gap: 8 }}>
                {(['front', 'both'] as PhotoSide[]).map((key) => (
                  <button key={key} type="button" data-testid={`schedule-camera-${key}`} onClick={() => setValue('side', key, { shouldDirty: true })}
                    style={{
                      height: 32, paddingInline: 12, borderRadius: 8, fontSize: 12,
                      border: `1px solid ${side === key ? T.accent : T.line}`,
                      background: side === key ? T.accent : T.white,
                      color: side === key ? '#fff' : T.ink,
                    }}>
                    {key === 'front' ? c.cameraFront : c.cameraBoth}
                  </button>
                ))}
              </div>
            </Field>
          )}
          </>
          )}
        </div>

        {/* When: the reference's own column, its five rules stacked, and the block the chosen one needs
            opening right under its own radio. */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {(['exact', 'hourly', 'daily', 'weekly', 'monthly'] as Recurrence[]).map((key) => (
            <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: T.ink, cursor: 'pointer' }}>
                <span style={{
                  display: 'grid', placeItems: 'center', width: 15, height: 15, borderRadius: 999,
                  border: `1px solid ${recurrence === key ? T.accent : T.line}`, background: T.white,
                }}>
                  {recurrence === key && <span style={{ width: 7, height: 7, borderRadius: 999, background: T.accent }} />}
                </span>
                <input type="radio" checked={recurrence === key} onChange={() => setValue('recurrence', key, { shouldDirty: true })} className="sr-only"
                  data-testid={`schedule-repeat-${key}`} />
                {c.recurrence[key]}
              </label>

              {recurrence === key && key === 'exact' && (
                <Field label={c.scheduleTime}>
                  <input type="datetime-local" value={when} onChange={(e) => setValue('when', e.target.value, { shouldDirty: true })}
                    data-testid="schedule-when" style={{ ...boxStyle, direction: 'ltr' }} />
                </Field>
              )}

              {/* «باستمرار»: no date and no start time, only the minute of every hour. */}
              {recurrence === key && key === 'hourly' && (
                <Field label={c.scheduleMinute}>
                  <select value={minute} onChange={(e) => setValue('minute', Number(e.target.value), { shouldDirty: true })}
                    data-testid="schedule-minute" style={{ ...boxStyle, direction: 'ltr' }}>
                    {Array.from({ length: 59 }, (_, i) => i + 1).map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </Field>
              )}

              {recurrence === key && key === 'daily' && (
                <Field label={c.scheduleTime}>
                  <input type="time" value={time} onChange={(e) => setValue('time', e.target.value, { shouldDirty: true })}
                    data-testid="schedule-daily-time" style={{ ...boxStyle, direction: 'ltr' }} />
                </Field>
              )}

              {/* «أسبوعيًا»: a weekday grid, and a time of its own for every day that is ticked. */}
              {recurrence === key && key === 'weekly' && (
                <div data-testid="schedule-week" style={{ display: 'flex', flexDirection: 'column', gap: 4, border: `1px solid ${T.line}`, borderRadius: 8, padding: 8 }}>
                  {week.map((entry, index) => (
                    <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Check checked={entry.on} label={(c.weekdays as Record<string, string>)[String(index)]}
                        onChange={(next) => setValue('week', week.map((d, i) => (i === index ? { ...d, on: next } : d)), { shouldDirty: true })} />
                      <input type="time" value={entry.time} disabled={!entry.on}
                        onChange={(e) => setValue('week', week.map((d, i) => (i === index ? { ...d, time: e.target.value } : d)), { shouldDirty: true })}
                        data-testid={`schedule-week-${index}`}
                        style={{ ...boxStyle, height: 28, width: 110, marginInlineStart: 'auto', direction: 'ltr', opacity: entry.on ? 1 : 0.5 }} />
                    </div>
                  ))}
                </div>
              )}

              {recurrence === key && key === 'monthly' && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <Field label={c.scheduleDay}>
                    <select value={day} onChange={(e) => setValue('day', Number(e.target.value), { shouldDirty: true })}
                      data-testid="schedule-day" style={{ ...boxStyle, direction: 'ltr' }}>
                      {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </Field>
                  <Field label={c.scheduleTime}>
                    <input type="time" value={time} onChange={(e) => setValue('time', e.target.value, { shouldDirty: true })}
                      data-testid="schedule-monthly-time" style={{ ...boxStyle, direction: 'ltr' }} />
                  </Field>
                </div>
              )}
            </div>
          ))}

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: T.dim }}>
            <span>{c.payload}:</span>
            <code data-testid="schedule-payload" style={{ fontFamily: 'monospace', direction: 'ltr', color: T.ink }}>
              {payload || '—'}
            </code>
          </div>
        </div>

        {error && <p role="alert" data-testid="schedule-error" style={{ gridColumn: '1 / -1', fontSize: 11.5, color: '#DF1B41' }}>{error}</p>}
      </div>
    </ModalShell>
  );
}
