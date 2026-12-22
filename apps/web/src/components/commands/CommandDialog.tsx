'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { CommandDevice, CommandKind, CommandRow, GprsTemplate, PhotoSide, previewPayload, statusColor } from '@/lib/commands';
import { Check, FooterButtons, ModalShell, Select, T } from '@/components/reports/injaz-ui';
import { CheckIcon, ChevronIcon, SendIcon } from '@/components/ui/icons';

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
  const [picked, setPicked] = useState<string[]>([]);
  const [deviceQuery, setDeviceQuery] = useState('');
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const [kind, setKind] = useState<CommandKind>('custom');
  const [text, setText] = useState('');
  const [side, setSide] = useState<PhotoSide>('front');
  const [autoSend, setAutoSend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<CommandRow[] | null>(null);
  const [templates, setTemplates] = useState<GprsTemplate[]>([]);
  const devicesBox = useRef<HTMLDivElement>(null);
  const kindBox = useRef<HTMLDivElement>(null);

  // The page owns the selection, and it hands down a new array on every render. Reading it through a ref
  // and resetting on `open` alone is what keeps a device the operator ticked from being unticked by the
  // next render of the page behind the dialog.
  const selectedRef = useRef(selected);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  useEffect(() => {
    if (!open) return;
    setPicked(selectedRef.current);
    setDeviceQuery(''); setDevicesOpen(false); setKindOpen(false);
    setKind('custom'); setText(''); setSide('front'); setAutoSend(true);
    setError(''); setResults(null);
  }, [open]);

  // The saved texts, offered for a custom command only: a camera request is not a text somebody writes.
  useEffect(() => {
    if (!open) return;
    void (async () => {
      try {
        const answer = await api<{ rows: GprsTemplate[] }>('/commands/templates?limit=100');
        setTemplates(answer.rows ?? []);
      } catch { setTemplates([]); }
    })();
  }, [open]);

  useEffect(() => {
    if (!devicesOpen && !kindOpen) return;
    const onDown = (e: MouseEvent) => {
      if (devicesOpen && !devicesBox.current?.contains(e.target as Node)) setDevicesOpen(false);
      if (kindOpen && !kindBox.current?.contains(e.target as Node)) setKindOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [devicesOpen, kindOpen]);

  const shown = useMemo(() => {
    const needle = deviceQuery.trim().toLowerCase();
    return needle ? devices.filter((d) => d.label.toLowerCase().includes(needle)) : devices;
  }, [devices, deviceQuery]);

  const payload = previewPayload(kind, text, side);
  const canSend = picked.length > 0 && (kind === 'photo' || payload.length > 0);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const answer = await api<{ rows: CommandRow[] }>('/commands', {
        method: 'POST',
        body: JSON.stringify({
          deviceIds: picked,
          kind,
          text: kind === 'custom' ? text : undefined,
          side: kind === 'photo' ? side : undefined,
          queueWhenOffline: autoSend,
        }),
      });
      setResults(answer.rows ?? []);
    } catch (e) {
      // The api's own refusal text is the useful one («النص كله أرقام سادس عشرية…»), so it is shown as is.
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setBusy(false);
    }
  }

  const sent = (results ?? []).filter((r) => r.status === 'sent').length;
  const queued = (results ?? []).filter((r) => r.status === 'queued').length;
  const failed = (results ?? []).filter((r) => r.status === 'failed').length;
  const chosenLabel = picked.length === 0
    ? c.chooseDevices
    : picked.length === 1
      ? devices.find((d) => d.id === picked[0])?.label ?? `${picked.length}`
      : `${picked.length} ${c.devices}`;

  return (
    <ModalShell open={open} title={c.title} width={640} onClose={onClose}
      icon={<span style={{ display: 'inline-flex', color: T.accent }}><SendIcon className="size-4" /></span>}
      footer={results ? (
        <button type="button" onClick={onSent} data-testid="commands-done"
          style={{ height: 34, padding: '0 18px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.accent, color: '#fff', fontSize: 14, fontWeight: 500 }}>
          {c.done}
        </button>
      ) : (
        <FooterButtons onCancel={onClose} onSave={() => void submit()} cancelLabel={c.cancel} saveLabel={c.sendCommand} busy={busy ? 'save' : null} />
      )}>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* «إرسال»: GPRS is the only channel this phase has, and the SMS radio says so by being off. */}
        <Field label={c.send}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            <Radio checked label={c.gprsFull} onChange={() => undefined} />
            <Radio checked={false} disabled label={c.sms} onChange={() => undefined} />
          </div>
        </Field>

        <Check checked={autoSend} onChange={setAutoSend} label={c.autoSend} />
        <span style={{ fontSize: 10.5, color: T.dim, marginTop: -8 }}>{c.autoSendHint}</span>

        {/* «الأجهزة»: a box that opens a searchable list with a checkbox per device, as the reference has. */}
        <Field label={c.devices}>
          <div ref={devicesBox} style={{ position: 'relative' }}>
            <button type="button" data-testid="commands-devices-box" onClick={() => setDevicesOpen((o) => !o)}
              aria-expanded={devicesOpen}
              style={{ ...boxStyle, display: 'flex', alignItems: 'center', gap: 6, textAlign: 'start' }}>
              <span style={{ flex: 1, minWidth: 0, color: picked.length ? T.ink : T.placeholder, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {chosenLabel}
              </span>
              <ChevronIcon className="size-3" />
            </button>
            {devicesOpen && (
              <div style={panelStyle} data-testid="commands-devices-panel">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: 8, borderBottom: `1px solid ${T.line}` }}>
                  <input value={deviceQuery} onChange={(e) => setDeviceQuery(e.target.value)} placeholder={c.search}
                    autoFocus style={{ ...boxStyle, height: 30, flex: 1 }} />
                  <button type="button" onClick={() => setPicked(picked.length === devices.length ? [] : devices.map((d) => d.id))}
                    style={{ fontSize: 11, color: T.accent, whiteSpace: 'nowrap' }}>
                    {picked.length === devices.length ? c.clearAll : c.selectAll}
                  </button>
                </div>
                <div style={{ maxHeight: 190, overflowY: 'auto' }}>
                  {shown.length === 0 && <p style={{ padding: 10, fontSize: 11.5, color: T.dim }}>{c.noDevices}</p>}
                  {shown.map((device) => (
                    <div key={device.id} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 30, paddingInline: 10, borderBottom: `1px solid ${T.line}` }}>
                      <Check checked={picked.includes(device.id)} label={device.label}
                        onChange={(next) => setPicked((prev) => next ? [...prev, device.id] : prev.filter((id) => id !== device.id))} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Field>

        {/* «النوع»: the four the reference lists, with the two we cannot send shown switched off. */}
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
                    onClick={() => { if (option.soon) return; setKind(option.key as CommandKind); setKindOpen(false); setResults(null); }}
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
          {templates.length > 0 && (
            <Field label={c.fromTemplate}>
              <Select value="" width="100%" searchable placeholder={c.chooseTemplate}
                options={templates.map((tpl) => ({ key: tpl.id, label: tpl.title?.trim() || tpl.message.split('\n')[0] }))}
                onChange={(id) => { const tpl = templates.find((x) => x.id === id); if (tpl) { setText(tpl.message); setResults(null); } }} />
            </Field>
          )}
          <Field label={c.text}>
            <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={c.textPlaceholder}
              data-testid="commands-text" rows={2}
              style={{ ...boxStyle, height: 'auto', paddingBlock: 8, resize: 'vertical', fontFamily: 'monospace', direction: 'ltr' }} />
          </Field>
          </>
        ) : (
          <Field label={c.camera}>
            <div style={{ display: 'flex', gap: 8 }}>
              {(['front', 'both'] as PhotoSide[]).map((key) => (
                <button key={key} type="button" data-testid={`commands-camera-${key}`}
                  onClick={() => { setSide(key); setResults(null); }}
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

        {/* What will actually travel, on the screen before the button is pressed. */}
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

/** The four kinds the reference lists. The first and the last have no wire format here yet. */
const KINDS: { key: string; soon?: boolean }[] = [
  { key: 'serial', soon: true },
  { key: 'custom' },
  { key: 'photo' },
  { key: 'video', soon: true },
];

/** The four names, in the reference's own words. */
function kindLabel(c: { kindSerial: string; kindCustom: string; kindPhoto: string; kindVideo: string }, key: string): string {
  return ({ serial: c.kindSerial, custom: c.kindCustom, photo: c.kindPhoto, video: c.kindVideo } as Record<string, string>)[key] ?? key;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 500, color: T.ink }}>{label}</span>
      {children}
    </div>
  );
}

/** The reference's radio pair: one filled dot, and a second option greyed out. */
function Radio({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: () => void }) {
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: disabled ? T.muted : T.ink, cursor: disabled ? 'not-allowed' : 'pointer' }}>
      <span style={{
        display: 'grid', placeItems: 'center', width: 15, height: 15, borderRadius: 999,
        border: `1px solid ${checked ? T.accent : T.line}`, background: T.white,
      }}>
        {checked && <span style={{ width: 7, height: 7, borderRadius: 999, background: T.accent }} />}
      </span>
      <input type="radio" checked={checked} disabled={disabled} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

const boxStyle = {
  width: '100%', height: 34, borderRadius: 8, paddingInline: 10, fontSize: 12,
  border: `1px solid ${T.line}`, background: T.field, color: T.ink, outline: 'none',
} as const;

const panelStyle = {
  position: 'absolute', insetInlineStart: 0, insetInlineEnd: 0, top: 36, zIndex: 20,
  background: T.white, borderRadius: 10, border: `1px solid ${T.line}`,
  boxShadow: '0 10px 30px rgba(10,21,48,0.18)', overflow: 'hidden',
} as const;
