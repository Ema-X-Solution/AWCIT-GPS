'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { CommandDevice, CommandKind, CommandRow, GprsTemplate, PhotoSide, previewPayload, statusColor } from '@/lib/commands';
import { Check, FooterButtons, ModalShell, Select, T } from '@/components/reports/injaz-ui';
import { CheckIcon, ChevronIcon, SendIcon } from '@/components/ui/icons';
import { Field, KINDS, Radio, boxStyle, kindLabel, panelStyle } from './form-bits';
import { DevicePicker } from './DevicePicker';
import { SkeletonBar } from '@/components/ui/Skeleton';
import { useZodForm } from '@/components/ui/form';
import { apiErrorMessage } from '@/lib/api-error';

interface Props {
  open: boolean;
  devices: CommandDevice[];
  selected: string[];
  onClose: () => void;
  /** The send went through for at least one device: the page shows the log. */
  onSent: () => void;
}

/**
 * The send dialog, drawn the way the platform AWCIT compares with draws it: one screen, no second step.
 *
 * What it will send is on the screen before the button is pressed - the command text itself, or the
 * camera request it stands for - because that string is what reaches a device in a vehicle, and a
 * confirmation step that hides it would only add a click between the operator and the same mistake.
 *
 * Three things it does not offer, and says so by showing them switched off: SMS (phase one has no
 * message gateway), the serial command and the video request (neither has an agreed wire format for our
 * devices). The connection is GPRS and nothing else, so the screen never promises a channel it cannot
 * send on.
 */
export function CommandDialog({ open, devices, selected, onClose, onSent }: Props) {
  const t = useT();
  const c = t.commands;
  // The command's own values live in one store. The open/closed kind list, the templates being read
  // and the answer the api returned are view state and stay here.
  const schema = z.object({
    deviceIds: z.array(z.string()),
    kind: z.enum(['custom', 'photo']),
    text: z.string(),
    side: z.enum(['front', 'both']),
    autoSend: z.boolean(),
    // The template the text came from, so the box can show its name and offer to undo the pick; the
    // text itself stays editable, because a template is a starting point, not a lock.
    templateId: z.string(),
  });
  // The values type comes from the schema, named explicitly: with only the defaults to go on, the
  // form infers `deviceIds` as `never[]` from the empty literal and then refuses every string[].
  type CommandValues = z.infer<typeof schema>;
  const form = useZodForm<CommandValues>(schema, {
    defaultValues: { deviceIds: [], kind: 'custom', text: '', side: 'front', autoSend: true, templateId: '' },
  });
  const { setValue, watch, reset, handleSubmit, formState } = form;
  const values = watch();
  const picked = values.deviceIds;
  const kind = values.kind;
  const text = values.text;
  const side = values.side;
  const templateId = values.templateId;
  const [kindOpen, setKindOpen] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<CommandRow[] | null>(null);
  const [templates, setTemplates] = useState<GprsTemplate[]>([]);
  const [templatesBusy, setTemplatesBusy] = useState(false);
  const kindBox = useRef<HTMLDivElement>(null);

  // The page owns the selection, and it hands down a new array on every render. Reading it through a ref
  // and resetting on `open` alone is what keeps a device the operator ticked from being unticked by the
  // next render of the page behind the dialog.
  const selectedRef = useRef(selected);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  useEffect(() => {
    if (!open) return;
    reset({ deviceIds: selectedRef.current, kind: 'custom', text: '', side: 'front', autoSend: true, templateId: '' });
    setKindOpen(false);
    setError(''); setResults(null);
  }, [open, reset]);

  // The saved texts, offered for a custom command only: a camera request is not a text somebody writes.
  useEffect(() => {
    if (!open) return;
    void (async () => {
      setTemplatesBusy(true);
      try {
        const answer = await api<{ rows: GprsTemplate[] }>('/commands/templates?limit=100');
        setTemplates(answer.rows ?? []);
      } catch { setTemplates([]); } finally { setTemplatesBusy(false); }
    })();
  }, [open]);

  useEffect(() => {
    if (!kindOpen) return;
    const onDown = (e: MouseEvent) => { if (!kindBox.current?.contains(e.target as Node)) setKindOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [kindOpen]);

  const payload = previewPayload(kind, text, side);
  const canSend = picked.length > 0 && (kind === 'photo' || payload.length > 0);

  const submit = handleSubmit(async (values) => {
    setError('');
    try {
      const answer = await api<{ rows: CommandRow[] }>('/commands', {
        method: 'POST',
        body: JSON.stringify({
          deviceIds: values.deviceIds,
          kind: values.kind,
          text: values.kind === 'custom' ? values.text : undefined,
          side: values.kind === 'photo' ? values.side : undefined,
          queueWhenOffline: values.autoSend,
        }),
      });
      setResults(answer.rows ?? []);
    } catch (e) {
      // The api's own refusal text is the useful one («النص كله أرقام سادس عشرية…»), so it is shown as is.
      setError(apiErrorMessage(e, t));
    }
  });

  const sent = (results ?? []).filter((r) => r.status === 'sent').length;
  const queued = (results ?? []).filter((r) => r.status === 'queued').length;
  const failed = (results ?? []).filter((r) => r.status === 'failed').length;

  return (
    <ModalShell open={open} title={c.title} width={640} onClose={onClose}
      icon={<span style={{ display: 'inline-flex', color: T.accent }}><SendIcon className="size-4" /></span>}
      footer={results ? (
        <button type="button" onClick={onSent} data-testid="commands-done"
          style={{ height: 34, padding: '0 18px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.accent, color: '#fff', fontSize: 14, fontWeight: 500 }}>
          {c.done}
        </button>
      ) : (
        <FooterButtons onCancel={onClose} onSave={() => void submit()} cancelLabel={c.cancel} saveLabel={c.sendCommand} busy={formState.isSubmitting ? 'save' : null} />
      )}>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* «إرسال»: GPRS is the only channel this phase has, and the SMS radio says so by being off. */}
        <Field label={c.send}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            <Radio checked label={c.gprsFull} onChange={() => undefined} />
            <Radio checked={false} disabled label={c.sms} onChange={() => undefined} />
          </div>
        </Field>

        <Check checked={values.autoSend} onChange={(next) => setValue('autoSend', next, { shouldDirty: true })} label={c.autoSend} />
        <span style={{ fontSize: 10.5, color: T.dim, marginTop: -8 }}>{c.autoSendHint}</span>

        {/* «الأجهزة»: one box that opens the fleet, grouped by branch. */}
        <Field label={c.devices}>
          <DevicePicker devices={devices} picked={picked} onChange={(next) => { setValue('deviceIds', next, { shouldDirty: true }); setResults(null); }}
            testId="commands-devices-box" />
        </Field>

        {/* «النوع»: the four the reference lists, with the two we cannot send shown switched off. It
            comes after the devices, as the reference has it: the command follows the cars it is for. */}
        {picked.length > 0 && (
        <>
        <Field label={c.kind}>
          <div ref={kindBox} style={{ position: 'relative' }}>
            <button type="button" data-testid="commands-kind-box" onClick={() => setKindOpen((o) => !o)} aria-expanded={kindOpen}
              style={{ ...boxStyle, display: 'flex', alignItems: 'center', gap: 6, textAlign: 'start' }}>
              <span style={{ flex: 1, color: T.ink }}>{kindLabel(c, kind)}</span>
              <ChevronIcon className="size-3" />
            </button>
            {kindOpen && (
              <div style={panelStyle} data-testid="commands-kind-panel">
                {KINDS.map((option) => (
                  <button key={option.key} type="button" disabled={option.soon} data-testid={`commands-kind-${option.key}`}
                    onClick={() => { if (option.soon) return; setValue('kind', option.key as CommandKind, { shouldDirty: true }); setKindOpen(false); setResults(null); }}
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
          <>
          {/* The saved texts are still being read: a bar where the field will be, not a word saying so. */}
          {templatesBusy && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }} aria-busy="true">
              <SkeletonBar className="h-2.5 w-20" />
              <SkeletonBar className="h-[34px] w-full" />
            </div>
          )}
          {!templatesBusy && templates.length > 0 && (
            <Field label={c.fromTemplate}>
              <Select value={templateId} width="100%" searchable placeholder={c.chooseTemplate}
                options={templates.map((tpl) => ({ key: tpl.id, label: tpl.title?.trim() || tpl.message.split('\n')[0] }))}
                onChange={(id) => {
                  const tpl = templates.find((x) => x.id === id);
                  if (!tpl) return;
                  setValue('text', tpl.message, { shouldDirty: true });
                  setValue('templateId', id, { shouldDirty: true });
                  setResults(null);
                }}
                // Clearing the pick keeps the text that is already in the box: the operator may have edited it.
                onClear={() => { setValue('templateId', '', { shouldDirty: true }); setResults(null); }} />
            </Field>
          )}
          <Field label={c.text}>
            <textarea value={text} onChange={(e) => setValue('text', e.target.value, { shouldDirty: true })} placeholder={c.textPlaceholder}
              data-testid="commands-text" rows={2}
              style={{ ...boxStyle, height: 'auto', paddingBlock: 8, resize: 'vertical', fontFamily: 'monospace', direction: 'ltr' }} />
          </Field>
          </>
        ) : (
          <Field label={c.camera}>
            <div style={{ display: 'flex', gap: 8 }}>
              {(['front', 'both'] as PhotoSide[]).map((key) => (
                <button key={key} type="button" data-testid={`commands-camera-${key}`}
                  onClick={() => { setValue('side', key, { shouldDirty: true }); setResults(null); }}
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

        {/* What will actually travel, on the screen before the button is pressed - a dash until there is
            something to send, so the dialog's height is its content's and not a blank space. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: T.dim }}>
          <span>{c.payload}:</span>
          <code data-testid="commands-payload" style={{ fontFamily: 'monospace', direction: 'ltr', color: T.ink }}>
            {payload || '—'}
          </code>
        </div>

        {error && <p role="alert" data-testid="commands-error" style={{ fontSize: 11.5, color: '#DF1B41' }}>{error}</p>}

        {results && (
          <div data-testid="commands-result" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 12, fontSize: 12 }}>
              <span style={{ color: statusColor('sent') }}>{c.resultSent}: {sent}</span>
              <span style={{ color: statusColor('queued') }}>{c.resultQueued}: {queued}</span>
              <span style={{ color: statusColor('failed') }}>{c.resultFailed}: {failed}</span>
            </div>
            {(results ?? []).filter((r) => r.status === 'failed').map((r) => (
              <span key={r.id} style={{ fontSize: 11, color: '#DF1B41' }}>{r.vehicleName ?? r.imei} — {r.traccarResponse ?? c.resultFailed}</span>
            ))}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
