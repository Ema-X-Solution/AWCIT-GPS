'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { CommandDevice, GprsTemplate } from '@/lib/commands';
import { Check, FooterButtons, ModalShell, Select, T } from '@/components/reports/injaz-ui';
import { ChevronIcon, SendIcon } from '@/components/ui/icons';

interface Props {
  open: boolean;
  /** The template being edited, or null for a new one. */
  template: GprsTemplate | null;
  devices: CommandDevice[];
  onClose: () => void;
  onSaved: () => void;
}

/**
 * «قالب GPRS»: the form behind the third tab.
 *
 * The title is optional, as the reference's own form has it - an operator who only wants the text leaves
 * it empty and the list reads the message instead. The scope is the one choice that changes the form: the
 * whole fleet, or a chosen set, and the set only exists when it is chosen.
 *
 * The blue notice is the reference's, and it is not decoration: it says what the text may contain, which is
 * the difference between a template that works and one that reaches a device as a command it cannot parse.
 */
export function TemplateDialog({ open, template, devices, onClose, onSaved }: Props) {
  const t = useT();
  const c = t.commands;
  const [title, setTitle] = useState('');
  const [scope, setScope] = useState<'all' | 'devices'>('all');
  const [message, setMessage] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pageSize = 10;
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(template?.title ?? '');
    setScope((template?.scope as 'all' | 'devices') ?? 'all');
    setMessage(template?.message ?? '');
    setPicked(template?.deviceIds ?? []);
    setQuery('');
    setPage(1);
    setError('');
  }, [open, template]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? devices.filter((d) => d.label.toLowerCase().includes(needle)) : devices;
  }, [devices, query]);
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const visible = shown.slice((Math.min(page, pages) - 1) * pageSize, Math.min(page, pages) * pageSize);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const body = JSON.stringify({
        title: title.trim() || null,
        scope,
        message,
        deviceIds: scope === 'devices' ? picked : [],
      });
      if (template) await api(`/commands/templates/${template.id}`, { method: 'PATCH', body });
      else await api('/commands/templates', { method: 'POST', body });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell open={open} title={template ? c.templateEdit : c.templateNew} width={690} onClose={onClose}
      icon={<span style={{ display: 'inline-flex', color: T.accent }}><SendIcon className="size-4" /></span>}
      footer={<FooterButtons onCancel={onClose} onSave={() => void save()} cancelLabel={c.cancel} saveLabel={c.save} busy={busy ? 'save' : null} />}>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Field label={c.templateTitle}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={c.templateTitlePlaceholder}
            data-testid="template-title" style={boxStyle} />
        </Field>

        <Field label={c.templateScope}>
          <Select value={scope} onChange={(key) => setScope(key as 'all' | 'devices')} width="100%"
            options={[{ key: 'all', label: c.scopeAll }, { key: 'devices', label: c.scopeDevices }]}
            placeholder={c.templateScopePlaceholder} searchable />
        </Field>

        {scope === 'devices' && (
          <Field label={c.devices}>
            <div ref={box} style={{ border: `1px solid ${T.line}`, borderRadius: 10, overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 8, borderBottom: `1px solid ${T.line}` }}>
                <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={c.search}
                  data-testid="template-device-search" style={{ ...boxStyle, height: 30, flex: 1 }} />
                <button type="button" onClick={() => setPicked(picked.length === devices.length ? [] : devices.map((d) => d.id))}
                  style={{ fontSize: 11.5, color: T.accent, whiteSpace: 'nowrap' }}>
                  {picked.length === devices.length ? c.clearAll : c.selectAll}
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 10px', paddingInline: 8 }}>
                {visible.map((device) => (
                  <div key={device.id} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, borderBottom: `1px solid ${T.line}` }}>
                    <Check checked={picked.includes(device.id)} label={device.label}
                      onChange={(next) => setPicked((prev) => next ? [...prev, device.id] : prev.filter((id) => id !== device.id))} />
                  </div>
                ))}
                {visible.length === 0 && <p style={{ padding: 10, fontSize: 11.5, color: T.dim, gridColumn: '1 / -1' }}>{c.noDevices}</p>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, padding: 6, fontSize: 11.5, color: T.dim }}>
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}
                  style={{ display: 'grid', placeItems: 'center', width: 22, height: 22, opacity: page <= 1 ? 0.4 : 1 }}>
                  <ChevronIcon className="size-3 rotate-180 rtl:rotate-0" />
                </button>
                <span>{page} / {pages}</span>
                <button type="button" disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))}
                  style={{ display: 'grid', placeItems: 'center', width: 22, height: 22, opacity: page >= pages ? 0.4 : 1 }}>
                  <ChevronIcon className="size-3 rotate-0 rtl:rotate-180" />
                </button>
              </div>
            </div>
          </Field>
        )}

        <Field label={c.templateMessage}>
          <textarea value={message} onChange={(e) => setMessage(e.target.value)} placeholder={c.templateMessagePlaceholder}
            rows={3} data-testid="template-message"
            style={{ ...boxStyle, height: 'auto', paddingBlock: 8, resize: 'vertical', fontFamily: 'monospace', direction: 'ltr' }} />
        </Field>

        {/* The reference's blue notice, word for word: it is what tells an operator that a raw command is
            text and which placeholder the device's identifier is written with. */}
        <div style={{ background: '#EAF6FD', border: `1px solid #CDE8F6`, borderRadius: 8, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 12, color: '#0A6E8F' }}>{c.templateNoticeRaw}</span>
          <span style={{ fontSize: 12, color: '#0A6E8F' }}>{c.templateNoticeValue}</span>
        </div>

        {error && <p role="alert" data-testid="template-error" style={{ fontSize: 11.5, color: '#DF1B41' }}>{error}</p>}
      </div>
    </ModalShell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 500, color: T.ink }}>{label}</span>
      {children}
    </div>
  );
}

const boxStyle = {
  width: '100%', height: 34, borderRadius: 8, paddingInline: 10, fontSize: 12,
  border: `1px solid ${T.line}`, background: T.field, color: T.ink, outline: 'none',
} as const;
