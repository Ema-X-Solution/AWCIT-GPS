'use client';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { CommandDevice, CommandKind, CommandRow, PhotoSide, previewPayload, statusColor } from '@/lib/commands';
import { Check, FooterButtons, ModalShell, Select, T } from '@/components/reports/injaz-ui';
import { SendIcon } from '@/components/ui/icons';

interface Props {
  open: boolean;
  devices: CommandDevice[];
  selected: string[];
  onClose: () => void;
  /** The send went through for at least one device: the panel shows the log. */
  onSent: () => void;
}

/**
 * The send dialog: connection, the devices, the kind, then a confirmation that shows the exact payload.
 *
 * Two things it does not offer, because the server cannot do them: SMS (phase one has no message
 * gateway) and the video or scheduled command. The connection field is GPRS and nothing else, so the
 * screen never promises a channel that is not wired.
 *
 * The confirmation step exists because a command reaches a device in a vehicle: it names the devices and
 * shows the string that will be written to them, which is the last place a typo can be caught.
 */
export function CommandDialog({ open, devices, selected, onClose, onSent }: Props) {
  const t = useT();
  const c = t.commands;
  const [phase, setPhase] = useState<'form' | 'confirm' | 'done'>('form');
  const [picked, setPicked] = useState<string[]>(selected);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<CommandKind>('custom');
  const [text, setText] = useState('');
  const [side, setSide] = useState<PhotoSide>('front');
  const [autoSend, setAutoSend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<CommandRow[]>([]);

  // Every time the dialog opens it starts from the panel's own selection, not from the last send.
  useEffect(() => {
    if (!open) return;
    setPhase('form'); setPicked(selected); setQuery(''); setKind('custom'); setText('');
    setSide('front'); setAutoSend(true); setError(''); setResults([]);
  }, [open, selected]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? devices.filter((d) => d.label.toLowerCase().includes(needle)) : devices;
  }, [devices, query]);

  const payload = previewPayload(kind, text, side);
  const canSend = picked.length > 0 && (kind === 'photo' || payload.length > 0);

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const answer = await api<{ rows: CommandRow[] }>('/commands', {
        method: 'POST',
        body: JSON.stringify({ deviceIds: picked, kind, text: kind === 'custom' ? text : undefined, side: kind === 'photo' ? side : undefined, queueWhenOffline: autoSend }),
      });
      setResults(answer.rows ?? []);
      setPhase('done');
    } catch (e) {
      // The api's own refusal text is the useful one ("النص كله أرقام سادس عشرية…"), so it is shown as is.
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setBusy(false);
    }
  }

  const sent = results.filter((r) => r.status === 'sent').length;
  const queued = results.filter((r) => r.status === 'queued').length;
  const failed = results.filter((r) => r.status === 'failed').length;

  return (
    <ModalShell open={open} title={phase === 'confirm' ? c.confirmTitle : c.title} width={420} icon={<span style={{ display: 'inline-flex', color: T.accent }}><SendIcon className="size-4" /></span>}
      onClose={onClose}
      footer={phase === 'form' ? (
        <FooterButtons onCancel={onClose} onSave={() => setPhase('confirm')} cancelLabel={c.cancel} saveLabel={c.send} busy={null} />
      ) : phase === 'confirm' ? (
        <FooterButtons onCancel={() => setPhase('form')} onSave={() => void submit()} cancelLabel={c.back} saveLabel={c.confirm} busy={busy ? 'save' : null} />
      ) : (
        <button type="button" onClick={onSent} data-testid="commands-done"
          style={{ height: 34, padding: '0 18px', borderRadius: 8, border: `1px solid ${T.accent}`, background: T.accent, color: '#fff', fontSize: 14, fontWeight: 500 }}>
          {c.done}
        </button>
      )}>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {phase === 'form' && (
          <>
            <Label text={c.connection}>
              <div data-testid="commands-channel" style={chipBox}>{c.gprs}</div>
            </Label>

            <Check checked={autoSend} onChange={setAutoSend} label={c.autoSend} />
            <span style={{ fontSize: 10.5, color: T.dim, marginTop: -6 }}>{c.autoSendHint}</span>

            <Label text={c.devices}>
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={c.search} data-testid="commands-dialog-search" style={inputBox} />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBlock: 6 }}>
                <span style={{ fontSize: 11, color: T.dim }}>{picked.length} / {devices.length}</span>
                <button type="button" onClick={() => setPicked(picked.length === devices.length ? [] : devices.map((d) => d.id))}
                  data-testid="commands-dialog-select-all" style={{ fontSize: 11, color: T.accent }}>{picked.length === devices.length ? c.clearAll : c.selectAll}</button>
              </div>
              <div style={{ maxHeight: 150, overflowY: 'auto', border: `1px solid ${T.line}`, borderRadius: 8 }}>
                {shown.map((device) => (
                  <div key={device.id} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, paddingInline: 8, borderBottom: `1px solid ${T.line}` }}>
                    <Check checked={picked.includes(device.id)} label={device.label}
                      onChange={(next) => setPicked((prev) => next ? [...prev, device.id] : prev.filter((id) => id !== device.id))} />
                  </div>
                ))}
              </div>
            </Label>

            <Label text={c.kind}>
              <Select value={kind} onChange={(key) => setKind(key as CommandKind)} width="100%"
                options={[{ key: 'custom', label: c.kindCustom }, { key: 'photo', label: c.kindPhoto }]} placeholder={c.kind} />
            </Label>

            {kind === 'custom' ? (
              <Label text={c.text}>
                <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={c.textPlaceholder} data-testid="commands-text"
                  rows={3} style={{ ...inputBox, height: 'auto', paddingBlock: 8, resize: 'vertical', fontFamily: 'monospace', direction: 'ltr' }} />
              </Label>
            ) : (
              <Label text={c.camera}>
                <Select value={side} onChange={(key) => setSide(key as PhotoSide)} width="100%"
                  options={[{ key: 'front', label: c.cameraFront }, { key: 'both', label: c.cameraBoth }]} placeholder={c.camera} />
              </Label>
            )}
            {error && <p role="alert" data-testid="commands-error" style={{ fontSize: 11.5, color: '#DF1B41' }}>{error}</p>}
          </>
        )}

        {phase === 'confirm' && (
          <>
            <p style={{ fontSize: 12.5, color: T.ink }}>{c.confirmBody}</p>
            <div style={{ fontSize: 12, color: T.ink, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <Row label={c.devices} value={String(picked.length)} />
              <Row label={c.connection} value={c.gprs} />
              <Row label={c.kind} value={kind === 'photo' ? c.kindPhoto : c.kindCustom} />
              <Row label={c.payload} value={payload} mono />
              <Row label={c.autoSend} value={autoSend ? c.yes : c.no} />
            </div>
          </>
        )}

        {phase === 'done' && (
          <>
            <div data-testid="commands-result" style={{ display: 'flex', gap: 10, fontSize: 12 }}>
              <span style={{ color: statusColor('sent') }}>{c.resultSent}: {sent}</span>
              <span style={{ color: statusColor('queued') }}>{c.resultQueued}: {queued}</span>
              <span style={{ color: statusColor('failed') }}>{c.resultFailed}: {failed}</span>
            </div>
            {failed > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {results.filter((r) => r.status === 'failed').map((r) => (
                  <span key={r.id} style={{ fontSize: 11, color: '#DF1B41' }}>{r.vehicleName ?? r.imei} — {r.traccarResponse ?? c.resultFailed}</span>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </ModalShell>
  );
}

function Label({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 500, color: T.ink }}>{text}</span>
      {children}
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={{ display: 'flex', gap: 8, justifyContent: 'space-between' }}>
      <span style={{ color: T.dim }}>{label}</span>
      <span style={{ color: T.ink, fontWeight: 500, fontFamily: mono ? 'monospace' : undefined, direction: mono ? 'ltr' : undefined, wordBreak: 'break-all' }}>{value}</span>
    </div>
  );
}

const inputBox = {
  width: '100%', height: 34, borderRadius: 8, paddingInline: 10, fontSize: 12,
  border: `1px solid ${T.line}`, background: T.field, color: T.ink, outline: 'none',
} as const;

const chipBox = {
  display: 'flex', alignItems: 'center', height: 34, borderRadius: 8, paddingInline: 10, fontSize: 12,
  border: `1px solid ${T.line}`, background: T.field, color: T.ink,
} as const;
