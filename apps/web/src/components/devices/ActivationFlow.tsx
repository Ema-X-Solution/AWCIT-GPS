'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { ApiError, api } from '@/lib/api';
import { activationPhase, contactState } from '@/lib/activation-phase';
import { formatTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { SkeletonBar } from '@/components/ui/Skeleton';
import { CatalogItem, CatalogPage, Device, FirstContact, ProtocolOption, Vehicle } from '@/lib/types';
import { useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { deviceCatalog } from '@/lib/device-catalog';

const field = 'w-full rounded-lg bg-shell-2 px-2.5 py-2 text-[12.5px] text-ink outline-none ring-1 ring-transparent placeholder:text-ink-dim focus:bg-shell focus:ring-brand';
const chip = 'rounded-full px-2 py-0.5 text-[11px] font-semibold';

interface Props {
  protocols: ProtocolOption[];
  vehicles: Vehicle[];
  onClose: () => void;
  onRegistered: () => void;
  /** A device registered earlier that has not connected: the screen resumes at its waiting state. */
  resumeDevice?: Device | null;
}

/**
 * The activation screen: find the model, then register the device.
 *
 * Three things this screen refuses to do, because each one is a wrong device row nobody would catch
 * later:
 *
 *   - it never picks a protocol for the operator. A model published under one protocol carries it; a
 *     model published under several asks which one, even when only one of them is switched on;
 *   - it never offers a model that cannot be registered. Those rows are shown with the reason they
 *     cannot be used (no published protocol, a protocol we do not know, a protocol that is catalogued
 *     only), and the button that would register them is not there;
 *   - it never shows a port or an address it made up. Both come from the protocol registry, which the
 *     server answers for.
 *
 * The test level is shown next to every model, because being in the catalog is not support: a
 * protocol that is `verified` has had a real device report through it, `tested` was driven end to end
 * on a disposable database, and `catalogued` has never run here at all.
 */
/**
 * What the server said, when it said something readable.
 *
 * The api returns its refusals as JSON (`{"message": "..."}`), and those messages are the ones worth
 * showing: "model X is published as a gt06 device, not a teltonika one" is what tells the operator
 * what to fix, where a generic "could not register" tells them to call someone.
 */
function serverMessage(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  try {
    const parsed = JSON.parse(error.message) as { message?: string | string[] };
    const message = Array.isArray(parsed.message) ? parsed.message.join('; ') : parsed.message;
    return message?.trim() || null;
  } catch {
    return error.message?.trim() || null;
  }
}

export function ActivationFlow({ protocols, vehicles, onClose, onRegistered, resumeDevice }: Props) {
  const t = useT();
  const [step, setStep] = useState<1 | 2 | 3>(resumeDevice ? 3 : 1);
  const [query, setQuery] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [protocolFilter, setProtocolFilter] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(true);
  const [page, setPage] = useState<CatalogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  // The row and the protocol are one choice: a name published twice has a row per protocol, and the
  // id that travels with the registration has to be the row of the protocol that was chosen.
  const [picked, setPicked] = useState<{ item: CatalogItem; protocol: string; modelId: string } | null>(null);
  // Optional, and collapsed by default: an installer who does not have the SIM to hand must not be
  // blocked from finishing the activation.
  const [simOpen, setSimOpen] = useState(false);
  const [saveError, setSaveError] = useState('');

  // The registration step's own form: the IMEI the device will report under, the car it belongs to,
  // and the SIM's details, which stay optional. The pattern is the one the input carried before.
  const step2 = useMemo(() => z.object({
    imei: z.string().trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._:\-]{0,63}$/, t.errors.identifierInvalid)
      .refine((value) => /[^0-9]/.test(value) || /^\d{15}$/.test(value), t.errors.imeiInvalid),
    vehicleId: z.string(),
    simNumber: z.string(), simIccid: z.string(), simCarrier: z.string(), simCountry: z.string(),
    apn: z.string(), apnUsername: z.string(), apnPassword: z.string(),
  }), [t.activation.imei]);
  const form = useZodForm(step2, {
    defaultValues: {
      imei: '', vehicleId: '', simNumber: '', simIccid: '', simCarrier: '', simCountry: '', apn: '', apnUsername: '', apnPassword: '',
    },
  });
  const { register: field2, watch: watch2, handleSubmit: submit2, formState: state2 } = form;
  const imeiValue = watch2('imei');
  const [device, setDevice] = useState<Device | null>(resumeDevice ?? null);
  const [contact, setContact] = useState<FirstContact | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (query.trim()) params.set('q', query.trim());
      if (manufacturer) params.set('manufacturer', manufacturer);
      if (protocolFilter) params.set('protocol', protocolFilter);
      if (onlyAvailable) params.set('onlyAvailable', '1');
      setPage(await deviceCatalog<CatalogPage>(`/device-catalog?${params.toString()}`));
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [query, manufacturer, protocolFilter, onlyAvailable]);

  // One request per settled search term: typing a model name must not send a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => () => { if (poll.current) clearInterval(poll.current); }, []);

  /** Ask the server where this activation stands, and keep asking while it is not finished. */
  const refreshContact = useCallback(async (id: string) => {
    try {
      const state = await api<FirstContact>(`/devices/${id}/first-contact`);
      setContact(state);
      if (state.firstFixReceivedAt && poll.current) clearInterval(poll.current);
    } catch { /* a failed poll is not a failed activation */ }
  }, []);

  // Resuming: the waiting state is measured from the registration, not from opening this screen, so
  // the phase is right on the first render and closing the screen never restarts the clock.
  useEffect(() => {
    if (!resumeDevice) return;
    void refreshContact(resumeDevice.id);
    poll.current = setInterval(() => void refreshContact(resumeDevice.id), 20000);
    return () => { if (poll.current) clearInterval(poll.current); };
  }, [resumeDevice, refreshContact]);

  const protocolOf = useCallback(
    (id: string) => protocols.find((p) => p.id === id),
    [protocols],
  );

  /** Every protocol this model is published under, with the catalog row that goes with each one. */
  const protocolChoices = useCallback(
    (item: CatalogItem) =>
      [
        ...(item.protocolId ? [{ protocolId: item.protocolId, modelId: item.id }] : []),
        ...item.alsoPublishedUnder.map((o) => ({ protocolId: o.protocolId, modelId: o.modelId })),
      ],
    [],
  );

  function pick(item: CatalogItem, protocol: string, modelId: string) {
    setPicked({ item, protocol, modelId });
  }

  const register = submit2(async (values) => {
    if (!picked) return;
    setSaveError('');
    try {
      const sim = {
        simNumber: values.simNumber, simIccid: values.simIccid, simCarrier: values.simCarrier,
        simCountry: values.simCountry, apn: values.apn, apnUsername: values.apnUsername, apnPassword: values.apnPassword,
      };
      const created = await api<Device>('/devices', {
        method: 'POST',
        body: JSON.stringify({
          imei: values.imei.trim(),
          protocol: picked.protocol,
          modelId: picked.modelId,
          ...Object.fromEntries(Object.entries(sim).filter(([, v]) => v.trim() !== '')),
          vehicleId: values.vehicleId || undefined,
        }),
      });
      notify.success(t.activation.registered);
      setDevice(created);
      setStep(3);
      onRegistered();
      // The screen keeps watching while it is open. A device that connects at minute 16 has to appear
      // as connected when the next poll answers, so nothing here stops on a count of polls: the poll
      // stops when the first valid fix arrives, or when the screen closes.
      void refreshContact(created.id);
      poll.current = setInterval(() => void refreshContact(created.id), 20000);
    } catch (error) {
      setSaveError(serverMessage(error) ?? t.activation.saveError);
    }
  });

  const chosenProtocol = picked ? protocolOf(picked.protocol) : undefined;
  // The address a device is pointed at. The deployment names it when it differs from the dashboard's
  // own host; otherwise the host the operator is already on is the one that works, which is why the
  // browser's own hostname is the fallback and not the source of truth.
  const serverHost = chosenProtocol?.deviceHost ?? (typeof window === 'undefined' ? '' : window.location.hostname);
  const steps = useMemo(() => [t.activation.step1, t.activation.step2, t.activation.step3], [t]);

  return (
    <section data-testid="activation-flow" className="rounded-xl border border-line bg-shell p-3">
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-bold text-ink">{t.activation.title}</h2>
        <ol className="flex items-center gap-1.5 text-[11.5px] text-ink-dim">
          {steps.map((label, i) => (
            <li key={label} data-testid={`activation-step-${i + 1}`}
              className={`rounded-full px-2 py-0.5 font-semibold ${step === i + 1 ? 'bg-brand text-white' : 'bg-shell-2'}`}>
              {i + 1}. {label}
            </li>
          ))}
        </ol>
        <button type="button" onClick={onClose} data-testid="activation-cancel"
          className="ms-auto rounded-lg bg-shell-2 px-2.5 py-1.5 text-[12px] font-semibold text-ink ring-1 ring-line hover:bg-shell-3">
          {t.activation.cancel}
        </button>
      </header>

      {step === 1 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[220px] flex-1 space-y-1">
              <span className="text-[11.5px] font-semibold text-ink-dim">{t.activation.search}</span>
              <input className={field} data-testid="catalog-search" value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder={t.activation.search} />
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] font-semibold text-ink-dim">{t.activation.manufacturer}</span>
              <select className={`${field} min-w-[160px]`} data-testid="catalog-manufacturer" value={manufacturer}
                onChange={(e) => setManufacturer(e.target.value)}>
                <option value="">{t.activation.allManufacturers}</option>
                {(page?.facets.manufacturers ?? []).map((m) => (
                  <option key={m.name} value={m.name}>{m.name} ({m.count})</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11.5px] font-semibold text-ink-dim">{t.activation.protocol}</span>
              <select className={`${field} min-w-[160px]`} data-testid="catalog-protocol" value={protocolFilter}
                onChange={(e) => setProtocolFilter(e.target.value)}>
                <option value="">{t.activation.allProtocols}</option>
                {(page?.facets.protocols ?? []).map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.count})</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-1.5 pb-2 text-[12px] text-ink-dim">
              <input type="checkbox" data-testid="catalog-only-available" checked={onlyAvailable}
                onChange={(e) => setOnlyAvailable(e.target.checked)} />
              {t.activation.onlyAvailable}
            </label>
          </div>

          <div className="text-[11.5px] text-ink-dim" data-testid="catalog-count">
            {page ? t.activation.shown(page.items.length, page.total) : <SkeletonBar className="h-2.5 w-28" />}
          </div>

          {loadError && (
            <div className="rounded-lg bg-shell-2 p-3 text-[12.5px] text-ink">
              <span data-testid="catalog-error">{t.activation.loadError}</span>
              <button type="button" onClick={() => void load()} className="ms-2 font-semibold text-brand">{t.activation.retry}</button>
            </div>
          )}

          <ul className="max-h-[46vh] divide-y divide-line overflow-y-auto rounded-lg border border-line" data-testid="catalog-list">
            {!loading && page?.items.length === 0 && (
              <li className="px-3 py-6 text-center text-[12.5px] text-ink-dim" data-testid="catalog-empty">{t.activation.empty}</li>
            )}
            {(page?.items ?? []).map((item) => {
              const choices = protocolChoices(item);
              const selected = picked?.item.id === item.id;
              return (
                <li key={item.id} data-testid={`catalog-row-${item.id}`} className={`px-3 py-2 ${selected ? 'bg-shell-2' : ''}`}
                  // A model published under one protocol needs no choice: the row is the choice.
                  onClick={() => { if (choices.length === 1 && protocolOf(choices[0].protocolId)) pick(item, choices[0].protocolId, choices[0].modelId); }}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold text-ink" dir="ltr">{item.displayName}</span>
                    <span className="text-[11.5px] text-ink-dim">{item.manufacturer ?? '—'}</span>
                    {item.testLevel && (
                      <span className={`${chip} bg-shell-3 text-ink-dim`} data-testid={`catalog-level-${item.id}`}>
                        {(t.activation.levels as Record<string, string>)[item.testLevel] ?? item.testLevel}
                      </span>
                    )}
                    <span className={`${chip} ${item.available ? 'bg-brand/15 text-brand' : 'bg-shell-3 text-ink-dim'}`}
                      data-testid={`catalog-state-${item.id}`}>
                      {item.available ? t.activation.available : t.activation.notAvailable}
                    </span>
                    <span className="ms-auto flex items-center gap-1.5">
                      {choices.length > 1 ? (
                        <span className="text-[11.5px] text-ink-dim">{t.activation.chooseProtocol}</span>
                      ) : null}
                      {choices.map((choice) => {
                        const protocol = protocolOf(choice.protocolId);
                        const available = Boolean(protocol);
                        return (
                          <button key={choice.protocolId} type="button" disabled={!available}
                            data-testid={`catalog-pick-${item.id}-${choice.protocolId}`}
                            onClick={() => pick(item, choice.protocolId, choice.modelId)}
                            className={`rounded-lg px-2.5 py-1 text-[11.5px] font-bold transition ${
                              selected && picked?.protocol === choice.protocolId
                                ? 'bg-brand text-white'
                                : available
                                  ? 'bg-shell-2 text-ink ring-1 ring-line hover:bg-shell-3'
                                  : 'cursor-not-allowed bg-shell-2 text-ink-dim/60'
                            }`}>
                            {protocol?.name ?? choice.protocolId}
                          </button>
                        );
                      })}
                    </span>
                  </div>
                  {!item.available && (
                    <p className="mt-1 text-[11.5px] text-ink-dim" data-testid={`catalog-reason-${item.id}`}>
                      {item.unavailableReason === 'no-protocol'
                        ? t.activation.noProtocol
                        : item.unavailableReason === 'unknown-protocol'
                          ? t.activation.unknownProtocol
                          : t.activation.catalogOnly}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="flex justify-end">
            <button type="button" disabled={!picked} data-testid="activation-next" onClick={() => setStep(2)}
              className="rounded-lg bg-brand px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-50">
              {t.activation.next}
            </button>
          </div>
        </div>
      )}

      {step === 2 && picked && (
        <div className="space-y-3">
          <p className="text-[12.5px] text-ink" dir="ltr">{picked.item.displayName} · {picked.protocol}</p>
          <label className="block space-y-1">
            <span className="text-[11.5px] font-semibold text-ink-dim">{t.activation.imei}</span>
            <input className={field} dir="ltr" data-testid="activation-imei" {...field2('imei')} required />
          </label>
          <label className="block space-y-1">
            <span className="text-[11.5px] font-semibold text-ink-dim">{t.activation.vehicle}</span>
            <select className={field} data-testid="activation-vehicle" {...field2('vehicleId')}>
              <option value="">{t.activation.unassigned}</option>
              {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
          <details open={simOpen} onToggle={(e) => setSimOpen((e.target as HTMLDetailsElement).open)}
            className="rounded-lg bg-shell-2 p-2.5" data-testid="activation-sim">
            <summary className="cursor-pointer text-[12px] font-semibold text-ink-dim">{t.activation.simTitle}</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {([
                ['simNumber', t.activation.simNumber],
                ['simIccid', t.activation.simIccid],
                ['simCarrier', t.activation.simCarrier],
                ['simCountry', t.activation.simCountry],
                ['apn', t.activation.apn],
                ['apnUsername', t.activation.apnUsername],
              ] as const).map(([key, label]) => (
                <label key={key} className="block space-y-1">
                  <span className="text-[11px] font-semibold text-ink-dim">{label}</span>
                  <input className={field} dir="ltr" data-testid={`activation-${key}`} {...field2(key)} />
                </label>
              ))}
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-ink-dim">{t.activation.apnPassword}</span>
                <input className={field} dir="ltr" type="password" autoComplete="new-password"
                  data-testid="activation-apnPassword" {...field2('apnPassword')} />
                <span className="block text-[10.5px] text-ink-dim">{t.activation.apnPasswordHint}</span>
              </label>
            </div>
          </details>

          {saveError && <p className="text-[12px] font-semibold text-danger" data-testid="activation-error">{saveError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setStep(1)}
              className="rounded-lg bg-shell-2 px-3 py-2 text-[12.5px] font-semibold text-ink ring-1 ring-line hover:bg-shell-3">
              {t.activation.back}
            </button>
            <button type="button" disabled={state2.isSubmitting || !imeiValue.trim()} onClick={() => void register()} data-testid="activation-save"
              className="rounded-lg bg-brand px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-50">
              {state2.isSubmitting ? t.activation.saving : t.activation.save}
            </button>
          </div>
        </div>
      )}

      {step === 3 && device && (
        <div className="space-y-3" data-testid="activation-result">
          <p className="text-[13px] font-semibold text-ink">{t.activation.registered} · <span dir="ltr">{device.imei}</span></p>
          <div className="rounded-lg bg-shell-2 p-3">
            <p className="mb-1.5 text-[11.5px] font-semibold text-ink-dim">{t.activation.connection}</p>
            <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-ink">
              <span>{t.activation.server}: <span dir="ltr" className="font-mono" data-testid="activation-server">{serverHost}</span></span>
              <span>{t.activation.port}: <span dir="ltr" className="font-mono" data-testid="activation-port">{chosenProtocol?.listenerPort ?? '—'}</span></span>
            </div>
          </div>
          <div className="space-y-1 rounded-lg bg-shell-2 p-3 text-[12.5px]">
            <p className="font-semibold text-ink-dim">{t.activation.waiting}</p>
            <p data-testid="activation-first-contact" className={contact?.firstLiveReceivedAt ? 'font-semibold text-brand' : 'text-ink-dim'}>
              {contact?.firstLiveReceivedAt
                ? `✓ ${t.activation.firstContact} · ${formatTime(contact.firstLiveReceivedAt, t.dateLocale)}`
                : contact?.firstReplayedReceivedAt
                  // Replay proves the system received a record, not that the device is connected.
                  ? `· ${t.activation.replayedOnly} · ${formatTime(contact.firstReplayedReceivedAt, t.dateLocale)}`
                  : `· ${t.activation.firstContact}: ${t.activation.waitingContact}`}
            </p>
            <p data-testid="activation-first-fix" className={contact?.firstFixReceivedAt ? 'font-semibold text-brand' : 'text-ink-dim'}>
              {contact?.firstFixReceivedAt
                ? `✓ ${t.activation.firstFix} · ${formatTime(contact.firstFixAt!, t.dateLocale)}${contact.firstFix ? ` · ${contact.firstFix.lat.toFixed(5)}, ${contact.firstFix.lon.toFixed(5)}` : ''}`
                : `· ${contact?.firstReceivedAt ? t.activation.waitingFix : t.activation.firstFix}`}
            </p>
          </div>
          {/* Three phases measured from the registration on the server, so they survive closing the
              screen, and they keep being right however late the device is. */}
          {!contact?.hasValidFix && (
            <p className="text-[11.5px] text-ink-dim" data-testid="activation-phase">
              {activationPhase(contact?.secondsSinceRegistration ?? 0) === 'waiting'
                ? t.activation.phaseWait
                : activationPhase(contact?.secondsSinceRegistration ?? 0) === 'guidance'
                  ? t.activation.phaseGuide
                  : t.activation.phaseStalled}
            </p>
          )}
          {/* A historical fix the device did not deliver is not the device reporting: say so plainly,
              and say which history it is. Replay is a fact; an older row is an unknown. */}
          {contact?.hasHistoricalFixOnly && (
            <p className="text-[11.5px] font-semibold text-ink-dim" data-testid="activation-historical-only">
              {t.activation.historicalFixOnly}
            </p>
          )}
          {contact?.hasUnprovenFixOnly && (
            <p className="text-[11.5px] font-semibold text-ink-dim" data-testid="activation-unproven-only">
              {t.activation.unprovenFixOnly}
            </p>
          )}
          {contactState(contact) === 'live-no-fix' && (
            <p className="text-[11.5px] font-semibold text-brand" data-testid="activation-live-no-fix">
              {t.activation.waitingFix}
            </p>
          )}
          <div className="flex justify-end">
            <button type="button" onClick={onClose}
              className="rounded-lg bg-brand px-4 py-2 text-[12.5px] font-bold text-white transition hover:bg-brand-strong">
              {t.activation.done}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
