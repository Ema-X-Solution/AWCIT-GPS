'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { CommandDevice, CommandKind, PhotoSide, previewPayload, Recurrence, ScheduleRow } from '@/lib/commands';
import { Check, FooterButtons, ModalShell, T } from '@/components/reports/injaz-ui';
import { CheckIcon, ChevronIcon, ClockIcon } from '@/components/ui/icons';
import { Field, KINDS, Radio, boxStyle, kindLabel, panelStyle } from './form-bits';
import { DevicePicker } from './DevicePicker';

interface Props {
  open: boolean;
  devices: CommandDevice[];
  onClose: () => void;
  /** Saved: the table reloads and shows the new row. */
  onSaved: (row: ScheduleRow) => void;
}

/** `datetime-local` wants `yyyy-MM-ddTHH:mm` in the operator's own clock, not an ISO instant. */
function localInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
  const [picked, setPicked] = useState<string[]>([]);
  const [kindOpen, setKindOpen] = useState(false);
  const [kind, setKind] = useState<CommandKind>('custom');
  const [text, setText] = useState('');
  const [side, setSide] = useState<PhotoSide>('front');
  const [autoSend, setAutoSend] = useState(true);
  // A quarter of an hour from now, rounded to the minute: far enough to finish the form, near enough
  // that the operator usually only adjusts it.
  const [when, setWhen] = useState(() => localInput(Date.now() + 15 * 60_000));
  const [recurrence, setRecurrence] = useState<Recurrence>('once');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const kindBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setPicked([]); setKindOpen(false);
    setKind('custom'); setText(''); setSide('front'); setAutoSend(true);
    setWhen(localInput(Date.now() + 15 * 60_000)); setRecurrence('once');
    setError(''); setBusy(false);
  }, [open]);

  useEffect(() => {
    if (!kindOpen) return;
    const onDown = (e: MouseEvent) => { if (!kindBox.current?.contains(e.target as Node)) setKindOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [kindOpen]);

  const payload = previewPayload(kind, text, side);
  const canSave = picked.length > 0 && when !== '' && (kind === 'photo' || payload.length > 0);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const answer = await api<{ row: ScheduleRow }>('/commands/schedules', {
        method: 'POST',
        body: JSON.stringify({
          deviceIds: picked,
          kind,
          text: kind === 'custom' ? text : undefined,
          side: kind === 'photo' ? side : undefined,
          queueWhenOffline: autoSend,
          // The screen's own clock is what the operator picked; the api stores the instant it means.
          runAt: new Date(when).toISOString(),
          recurrence,
        }),
      });
      onSaved(answer.row);
    } catch (e) {
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell open={open} title={c.scheduleTitle} width={900} onClose={onClose}
      icon={<span style={{ display: 'inline-flex', color: T.accent }}><ClockIcon className="size-4" /></span>}
      footer={(
        <FooterButtons onCancel={onClose} onSave={() => void save()} cancelLabel={c.cancel} saveLabel={c.save}
          busy={busy ? 'save' : null} disabled={!canSave} />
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

          <Check checked={autoSend} onChange={setAutoSend} label={c.autoSend} />

          <Field label={c.devices}>
            <DevicePicker devices={devices} picked={picked} onChange={setPicked} testId="schedule-devices-box" />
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
                      onClick={() => { if (option.soon) return; setKind(option.key as CommandKind); setKindOpen(false); }}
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
              <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={c.textPlaceholder}
                data-testid="schedule-text" rows={2}
                style={{ ...boxStyle, height: 'auto', paddingBlock: 8, resize: 'vertical', fontFamily: 'monospace', direction: 'ltr' }} />
            </Field>
          ) : (
            <Field label={c.camera}>
              <div style={{ display: 'flex', gap: 8 }}>
                {(['front', 'both'] as PhotoSide[]).map((key) => (
                  <button key={key} type="button" data-testid={`schedule-camera-${key}`} onClick={() => setSide(key)}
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

        {/* When: the reference's own column. */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* «الوقت بالضبط» is the radio, «وقت» is the field: two different questions, and the reference
              labels them separately. */}
          <div>
            <Radio checked label={c.scheduleAt} onChange={() => undefined} />
          </div>
          <Field label={c.scheduleTime}>
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)}
              data-testid="schedule-when" style={{ ...boxStyle, direction: 'ltr' }} />
          </Field>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
            {(['once', 'daily', 'weekly', 'monthly'] as Recurrence[]).map((key) => (
              <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: T.ink, cursor: 'pointer' }}>
                <span style={{
                  display: 'grid', placeItems: 'center', width: 15, height: 15, borderRadius: 999,
                  border: `1px solid ${recurrence === key ? T.accent : T.line}`, background: T.white,
                }}>
                  {recurrence === key && <span style={{ width: 7, height: 7, borderRadius: 999, background: T.accent }} />}
                </span>
                <input type="radio" checked={recurrence === key} onChange={() => setRecurrence(key)} className="sr-only"
                  data-testid={`schedule-repeat-${key}`} />
                {c.recurrence[key]}
              </label>
            ))}
          </div>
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
