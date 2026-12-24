'use client';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ALERT_RULE_TYPES, ALERT_RULE_TYPE_CODES, requiredLists, type AlertRuleType, type RuleParamField, type RuleListSource } from '@awcit/core/browser';
import { useT, type Strings } from '@/lib/i18n';
import {
  SCHEDULE_PRESETS, SLOT_LABELS, codeLabel, emptyRuleDraft, draftFromRule, paramLabel, ruleToBody, ruleSchema,
  type AlertRule, type RuleDraft, type RuleFormValues,
} from '@/lib/alerts';
import { FormActions, FormProvider, useZodForm, useFormContext } from '@/components/ui/form';
import { Modal } from '@/components/ui/Modal';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { BellIcon, ChevronIcon, SearchIcon } from '@/components/ui/icons';
import { notify } from '@/components/ui/toast';

type Tab = 'devices' | 'type' | 'geofence' | 'schedule' | 'notifications' | 'command';
const TABS: Tab[] = ['devices', 'type', 'geofence', 'schedule', 'notifications', 'command'];

/** One vehicle, as the device list groups it. */
export interface DeviceChoice { id: string; name: string; groupId?: string | null; groupName?: string | null }
/** One zone, as the geofence tab lists it. */
export interface ZoneChoice { id: string; name: string }
/** One driver, for the driver-change types. */
export interface DriverChoice { id: string; name: string }

interface Props {
  open: boolean;
  /** The rule being edited, or null for a new one. */
  rule: AlertRule | null;
  devices: DeviceChoice[];
  zones: ZoneChoice[];
  drivers: DriverChoice[];
  /** «المعالم المهمة», for the POI types. */
  pois: ZoneChoice[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

/**
 * The rule form, as the platform draws it: one dialog, six tabs across the top, «الغاء» and «حفظ»
 * at the bottom. Each tab is its own component reading the same form, so the fields of a tab the
 * operator never opened still travel with the save.
 *
 * The parameters are drawn from the shared contract in `@awcit/core` rather than written out per
 * type: a number field is an input with its unit, a select is the platform's «يختار ...» list, and a
 * multi is the same checkbox list with search and select-all the rest of the dashboard uses. That is
 * why all twenty-one types fit in one file.
 */
export function AlertRuleDialog({ open, rule, devices, zones, drivers, pois, onClose, onSaved }: Props) {
  const t = useT();
  const [tab, setTab] = useState<Tab>('devices');
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const defaults = useMemo(() => (rule ? draftFromRule(rule) : emptyRuleDraft()), [rule]);
  const form = useZodForm(ruleSchema, { defaultValues: defaults as unknown as RuleFormValues });
  const { register, handleSubmit, reset, watch, setValue, formState } = form;
  const type = watch('type') as AlertRuleType;
  const lists = useMemo<RuleLists>(() => ({
    drivers: (Array.isArray(drivers) ? drivers : []).map((d) => ({ key: d.id, label: d.name })),
    zones: (Array.isArray(zones) ? zones : []).map((z) => ({ key: z.id, label: z.name })),
    poi: (Array.isArray(pois) ? pois : []).map((p) => ({ key: p.id, label: p.name })),
  }), [drivers, zones, pois]);

  // A type whose list is empty cannot be saved: the platform leaves the field empty and refuses, and
  // saying which screen has to be filled first is the only useful thing a refusal can add.
  const missing = useMemo(
    () => requiredLists(type).filter((source) => lists[source].length === 0),
    [type, lists],
  );

  useEffect(() => {
    if (!open) return;
    setTab('devices');
    setFailure('');
    reset(defaults as unknown as RuleFormValues);
  }, [open, defaults, reset]);

  const submit = handleSubmit(async () => {
    // The resolver checks the name, the type and that type's parameters; everything else the dialog
    // holds (the switches, the grid, the two lists) is read straight off the form.
    if (missing.length > 0) {
      setFailure(missingMessage(t, missing[0]));
      notify.error(missingMessage(t, missing[0]));
      return;
    }
    const values = form.getValues() as unknown as RuleDraft;
    setSaving(true);
    setFailure('');
    try {
      const body = JSON.stringify(ruleToBody(values));
      const { api } = await import('@/lib/api');
      if (rule) await api(`/alerts/rules/${rule.id}`, { method: 'PATCH', body });
      else await api('/alerts/rules', { method: 'POST', body });
      onSaved(t.alerts.form.saved);
    } catch (error) {
      // Both places: the line under the form for the field the operator is looking at, and the toast
      // for the case where the dialog is scrolled away from it.
      const message = error instanceof Error && error.message ? error.message : t.alerts.form.failed;
      setFailure(message);
      notify.error(message);
    } finally {
      setSaving(false);
    }
  });

  if (!open) return null;

  return (
    <Modal open title={rule ? t.alerts.form.editTitle : t.alerts.form.title} onClose={onClose} closeLabel={t.common.close}
      width="max-w-[690px]" frame="form" headerIcon={<BellIcon className="size-4 text-brand" />}>
      <FormProvider {...form}>
        <form onSubmit={submit} noValidate className="flex max-h-[calc(100dvh-7rem)] flex-col">
          <div role="tablist" className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-4">
            {TABS.map((key) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                className={`relative h-[42px] shrink-0 px-3 text-[12.5px] transition ${tab === key ? 'font-semibold text-brand-ink' : 'text-ink-dim hover:text-ink'}`}>
                {t.alerts.form.tabs[key]}
                {tab === key && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-brand" />}
              </button>
            ))}
          </div>

          <ListsContext.Provider value={lists}>
          {missing.length > 0 && (
            <p className="border-b border-line bg-shell-2 px-4 py-2 text-[11.5px] font-medium text-[#8a5a00]">
              {missingMessage(t, missing[0])}
            </p>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {tab === 'devices' && <DevicesTab devices={devices} />}
            {tab === 'type' && <TypeTab />}
            {tab === 'geofence' && <GeofenceTab zones={zones} />}
            {tab === 'schedule' && <ScheduleTab />}
            {tab === 'notifications' && <NotificationsTab />}
            {tab === 'command' && <CommandTab />}
            {/* A parameter the type asks for and the operator left empty is reported here too, so the
                message is visible from whichever tab is open. */}
            {!formState.isValid && Object.keys(formState.errors).length > 0 && tab !== 'type' && (
              <p className="mt-3 text-[11.5px] font-medium text-danger">{t.alerts.form.invalid}</p>
            )}
            {failure && <p className="mt-3 text-[11.5px] font-medium text-danger">{failure}</p>}
          </div>
          </ListsContext.Provider>

          <div className="flex shrink-0 items-center gap-3 border-t border-line px-4 py-3">
            {/* Our own footer, as every other form in the app draws it: «حفظ» at its end, «الغاء» at
                the other, from the shared FormActions. The dialog's body scrolls under it, never the
                whole dialog. */}
            <FormActions submitLabel={t.alerts.form.save} cancelLabel={t.alerts.form.cancel} onCancel={onClose} submitting={saving} />
          </div>
        </form>
      </FormProvider>
    </Modal>
  );
}

// ---- الأجهزة ------------------------------------------------------------------------------------

/**
 * The name, then the fleet: one block per vehicle group, «ليست في مجموعة» first, each with its own
 * search and select-all. A rule with nothing ticked watches every device, which the hint says.
 */
function DevicesTab({ devices }: { devices: DeviceChoice[] }) {
  const t = useT();
  const { register, watch, setValue } = useFormContext();
  const selected = (watch('deviceIds') as string[] | undefined) ?? [];
  const [query, setQuery] = useState('');
  // The group the box is showing. It starts on «كل الأجهزة» rather than the platform's «ليست في مجموعة»:
  // a device that sits in a group would otherwise be missing from the list an operator opens, which
  // reads as lost devices rather than as a filter.
  const [group, setGroup] = useState('all');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;

  const groups = useMemo(() => {
    const map = new Map<string, string>();
    for (const device of devices) if (device.groupId) map.set(device.groupId, device.groupName ?? device.groupId);
    return [...map.entries()];
  }, [devices]);

  const inGroup = (device: DeviceChoice) =>
    group === 'all' ? true : group === 'none' ? !device.groupId : device.groupId === group;
  const matches = devices.filter((device) => inGroup(device) && device.name.toLowerCase().includes(query.trim().toLowerCase()));
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const shown = matches.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const toggle = (id: string, on: boolean) =>
    setValue('deviceIds', on ? [...new Set([...selected, id])] : selected.filter((x) => x !== id), { shouldDirty: true });

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="rule-name" className="mb-1.5 block text-[12px] font-medium text-ink-dim">{t.alerts.form.name}</label>
        <input id="rule-name" {...register('name')} placeholder={t.alerts.form.namePlaceholder}
          className="h-[34px] w-full rounded-[8px] border border-line bg-shell px-3 text-[12.5px] text-ink outline-none focus:border-brand" />
      </div>

      <div>
        <span className="mb-1.5 block text-[12px] font-medium text-ink-dim">{t.alerts.form.tabs.devices}</span>
        {/* Above the box: the search and the two links, the way the platform lays them out. */}
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div className="relative h-[30px] min-w-0 flex-1">
            <SearchIcon className="pointer-events-none absolute end-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-dim" />
            <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={t.alerts.form.search}
              aria-label={t.alerts.form.search}
              className="h-[30px] w-full rounded-full bg-shell-2 ps-3 pe-8 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
          </div>
          <div className="flex items-center gap-2 text-[11.5px] font-semibold text-brand">
            <button type="button" onClick={() => setValue('deviceIds', [...new Set([...selected, ...matches.map((d) => d.id)])], { shouldDirty: true })}>
              {t.alerts.form.selectAll}
            </button>
            <span className="h-3 w-px bg-line" aria-hidden />
            <button type="button" onClick={() => setValue('deviceIds', selected.filter((id) => !matches.some((d) => d.id === id)), { shouldDirty: true })}>
              {t.alerts.form.clearAll}
            </button>
          </div>
        </div>

        {/* The box: the group picker at its top, the devices in two columns, the pager at its foot. */}
        <div className="rounded-[10px] border border-line p-3">
          <select value={group} onChange={(e) => { setGroup(e.target.value); setPage(1); }} aria-label={t.alerts.form.tabs.devices}
            className="mb-2 h-[30px] rounded-[8px] border border-line bg-shell px-2 text-[12px] text-ink outline-none focus:border-brand">
            <option value="all">{t.alerts.rules.allDevices}</option>
            <option value="none">{t.alerts.form.notInGroup}</option>
            {groups.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>

        <div className="grid gap-x-6 sm:grid-cols-2">
          {shown.map((device) => {
            const on = selected.includes(device.id);
            return (
              <label key={device.id} className="flex cursor-pointer items-center gap-2 rounded-[6px] px-1 py-[6px] text-[12.5px] text-ink hover:bg-shell-2">
                <input type="checkbox" checked={on} onChange={(e) => toggle(device.id, e.target.checked)} className="size-[15px] shrink-0 rounded" />
                <span className="truncate">{device.name}</span>
              </label>
            );
          })}
        </div>
        {shown.length === 0 && <p className="py-6 text-center text-[12px] text-ink-dim">{t.alerts.table.empty}</p>}

        {pages > 1 && (
          <div className="mt-2 flex items-center justify-center gap-1">
            <button type="button" onClick={() => setPage(Math.max(1, current - 1))} disabled={current <= 1}
              aria-label={t.table.prevPage} className="grid size-6 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-2 disabled:opacity-40">
              <ChevronIcon className="size-3 rotate-180 rtl:rotate-0" />
            </button>
            {Array.from({ length: pages }, (_, i) => i + 1).slice(Math.max(0, current - 3), Math.max(0, current - 3) + 5).map((n) => (
              <button key={n} type="button" onClick={() => setPage(n)} aria-current={n === current ? 'page' : undefined}
                className={`grid size-6 place-items-center rounded-lg text-[12px] transition hover:bg-shell-2 ${n === current ? 'border border-line font-semibold text-ink' : 'text-ink-dim'}`}>
                {n}
              </button>
            ))}
            <button type="button" onClick={() => setPage(Math.min(pages, current + 1))} disabled={current >= pages}
              aria-label={t.table.nextPage} className="grid size-6 place-items-center rounded-lg text-ink-dim transition hover:bg-shell-2 disabled:opacity-40">
              <ChevronIcon className="size-3 rtl:rotate-180" />
            </button>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

// ---- النوع --------------------------------------------------------------------------------------

/**
 * The type, with a search over the twenty-one names, and then that type's own parameters. Changing
 * the type clears the parameters, because another type's fields mean nothing here.
 */
function TypeTab() {
  const t = useT();
  const { watch, setValue } = useFormContext();
  const type = watch('type') as AlertRuleType;
  const params = (watch('params') as Record<string, unknown> | undefined) ?? {};
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const options = ALERT_RULE_TYPE_CODES.filter((code) => t.alerts.type[code].includes(query.trim()) || query.trim() === '');
  const spec = ALERT_RULE_TYPES[type];

  return (
    <div className="space-y-4">
      <div>
        <span className="mb-1.5 block text-[12px] font-medium text-ink-dim">{t.alerts.form.tabs.type}</span>
        <div className="relative">
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
            className="flex h-[34px] w-full items-center gap-2 rounded-[8px] border border-line bg-shell px-3 text-[12.5px] text-ink">
            <span className="min-w-0 flex-1 truncate text-start">{t.alerts.type[type]}</span>
            <SearchIcon className="size-3.5 shrink-0 text-ink-dim" />
          </button>
          {open && (
            <div className="absolute inset-x-0 top-[38px] z-30 rounded-[10px] bg-shell p-2 shadow-lg ring-1 ring-line">
              <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.alerts.form.chooseType} aria-label={t.alerts.form.chooseType}
                className="mb-1 h-[30px] w-full rounded-[6px] bg-shell-2 px-2 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
              <ul className="max-h-[240px] overflow-y-auto">
                {options.map((code) => (
                  <li key={code}>
                    <button type="button" onClick={() => { setValue('type', code, { shouldDirty: true, shouldValidate: true }); setValue('params', {}, { shouldDirty: true }); setOpen(false); setQuery(''); }}
                      className={`flex h-[30px] w-full items-center rounded-[6px] px-2 text-start text-[12px] hover:bg-shell-2 ${code === type ? 'font-semibold text-brand-ink' : 'text-ink'}`}>
                      <span className="truncate">{t.alerts.type[code]}</span>
                    </button>
                  </li>
                ))}
                {options.length === 0 && <li className="px-2 py-2 text-[12px] text-ink-dim">{t.alerts.table.empty}</li>}
              </ul>
            </div>
          )}
        </div>
      </div>

      {spec.fields.length === 0 && <p className="text-[12px] text-ink-dim">{t.alerts.type.sos}</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        {spec.fields.map((field) => (
          <ParamField key={field.key} field={field} value={params[field.key]} onChange={(next) => setValue(`params.${field.key}`, next, { shouldDirty: true, shouldValidate: true })} />
        ))}
      </div>
    </div>
  );
}

/** One parameter of the chosen type: a number with its unit, a «يختار ...» list, or a checkbox set. */
function ParamField({ field, value, onChange }: {
  field: RuleParamField;
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  const t = useT();
  const label = paramLabel(t, field.key);

  if (field.kind === 'number') {
    return (
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-medium text-ink-dim">{label}</span>
        <input type="number" inputMode="numeric" value={typeof value === 'number' ? value : ''}
          min={field.min} max={field.max}
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
          className="h-[34px] w-full rounded-[8px] border border-line bg-shell px-3 text-[12.5px] text-ink outline-none focus:border-brand" />
      </label>
    );
  }

  if (field.kind === 'select') {
    return (
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-medium text-ink-dim">{label}</span>
        <select value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)}
          className="h-[34px] w-full rounded-[8px] border border-line bg-shell px-2 text-[12.5px] text-ink outline-none focus:border-brand">
          <option value="">{placeholderFor(t, field.key)}</option>
          {(field.options ?? []).map((code) => <option key={code} value={code}>{codeLabel(t, field.key, code)}</option>)}
        </select>
      </label>
    );
  }

  // A multi: the dashboard's own checkbox list with search and select-all, filled from the list the
  // parameter names. The lists the account has no rows for (custom events) show the empty line.
  return <MultiSelectInline field={field} label={label} value={Array.isArray(value) ? (value as string[]) : []} onChange={(next) => onChange(next)} />;
}

/** The multi-select, which needs the account's lists from context rather than through five props. */
function MultiSelectInline({ field, label, value, onChange }: {
  field: RuleParamField; label: string; value: string[]; onChange: (next: string[]) => void;
}) {
  const t = useT();
  const lists = useLists();
  const options = (field.source ? lists[field.source] : []) ?? [];
  return (
    <div className="sm:col-span-2">
      <MultiSelect label={label} options={options} value={value} onChange={onChange} columns={2}
        searchLabel={t.alerts.form.search} selectAllLabel={t.alerts.form.selectAll} clearAllLabel={t.alerts.form.clearAll}
        emptyLabel={t.alerts.table.empty} />
    </div>
  );
}

/** What a save says when the list a type needs is still empty. */
function missingMessage(t: Strings, source: RuleListSource): string {
  if (source === 'zones') return t.alerts.form.noZones;
  if (source === 'drivers') return t.alerts.form.noDrivers;
  return t.alerts.form.noLandmarks;
}

/** «يختار حالة...», «يختار مخول...», «يختار الحالات...» - one placeholder per list, as the platform words them. */
function placeholderFor(t: Strings, key: string): string {
  const p = t.alerts.params;
  if (key === 'state') return p.chooseState;
  if (key === 'permission') return p.choosePermission;
  if (key === 'fuelState') return p.chooseFuel;
  if (key === 'taskStatuses') return p.chooseTask;
  if (key === 'expiryState') return p.chooseExpiry;
  return p.chooseState;
}

// ---- الحدود الجغرافية ---------------------------------------------------------------------------

/** «داخل المنطقة» / «خارج المنطقة» and the zones the rule watches. */
function GeofenceTab({ zones }: { zones: ZoneChoice[] }) {
  const t = useT();
  const { watch, setValue } = useFormContext();
  const type = watch('type') as AlertRuleType;
  const selected = (watch('zoneIds') as string[] | undefined) ?? [];
  const inside = type !== 'geofence_exit';
  const both = type === 'geofence_both';

  const choose = (next: 'in' | 'out') => {
    const code: AlertRuleType = next === 'in' ? 'geofence_enter' : 'geofence_exit';
    setValue('type', code, { shouldDirty: true, shouldValidate: true });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        {(['in', 'out'] as const).map((key) => (
          <label key={key} className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink">
            <input type="radio" name="geofence-direction" checked={both ? false : inside === (key === 'in')} onChange={() => choose(key)} />
            {key === 'in' ? t.alerts.form.zoneIn : t.alerts.form.zoneOut}
          </label>
        ))}
      </div>
      <p className="text-[11px] text-ink-dim">{t.alerts.form.zoneHint}</p>
      <MultiSelect options={zones.map((z) => ({ key: z.id, label: z.name }))} value={selected} columns={2}
        onChange={(next) => setValue('zoneIds', next, { shouldDirty: true })}
        searchLabel={t.alerts.form.search} selectAllLabel={t.alerts.form.selectAll} clearAllLabel={t.alerts.form.clearAll}
        emptyLabel={t.alerts.table.empty} />
    </div>
  );
}

// ---- جدول ---------------------------------------------------------------------------------------

/** The weekly grid: seven days by eight three-hour slots, with the three quick buttons above it. */
function ScheduleTab() {
  const t = useT();
  const { watch, setValue } = useFormContext();
  const schedule = watch('schedule') as RuleDraft['schedule'];
  const days = schedule?.days ?? [];
  // The weekday names the commands schedule already carries, so a day is spelled the same in both
  // grids: Sunday first, which is what the platform's own week starts on.
  const dayNames = [0, 1, 2, 3, 4, 5, 6].map((d) => t.commands.weekdays[d as 0 | 1 | 2 | 3 | 4 | 5 | 6]);

  const setPreset = (key: keyof typeof SCHEDULE_PRESETS) => setValue('schedule', SCHEDULE_PRESETS[key](), { shouldDirty: true });
  // A grid with any cell on is an armed schedule; a grid cleared back to nothing is a disarmed one, so
  // the two states stay in step without a switch of their own.
  const toggle = (day: number, slot: number) => {
    const next = days.map((row) => [...row]);
    next[day][slot] = !next[day][slot];
    setValue('schedule', { enabled: next.some((row) => row.some(Boolean)), days: next }, { shouldDirty: true });
  };

  return (
    <div className="space-y-3">
      {/* «جدول» with its own checkbox, as the platform draws it: a checkbox, not a switch. */}
      <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink">
        <input type="checkbox" checked={schedule?.enabled ?? false}
          onChange={(e) => setValue('schedule', { enabled: e.target.checked, days: days.length ? days : SCHEDULE_PRESETS.always().days }, { shouldDirty: true })}
          className="size-4 shrink-0 accent-brand" />
        {t.alerts.form.schedule}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {(['workdays', 'weekend', 'always'] as const).map((key) => (
          <button key={key} type="button" onClick={() => setPreset(key)}
            className="h-[34px] rounded-[8px] border border-line px-3 text-[12px] text-ink transition hover:bg-shell-2">
            {key === 'workdays' ? t.alerts.form.workdays : key === 'weekend' ? t.alerts.form.weekend : t.alerts.form.always}
          </button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr className="text-ink-dim">
              <th className="px-1 py-1 text-start font-medium" />
              {SLOT_LABELS.map((slot) => <th key={slot} className="px-1 py-1 text-center font-medium">{slot}</th>)}
            </tr>
          </thead>
          <tbody>
            {dayNames.map((name, day) => (
              <tr key={name}>
                <th scope="row" className="px-1 py-1 text-start font-medium text-ink">{name}</th>
                {SLOT_LABELS.map((slot, index) => (
                  <td key={slot} className="p-[2px] text-center">
                    <button type="button" role="checkbox" aria-checked={days[day]?.[index] === true} aria-label={`${name} ${slot}`}
                      onClick={() => toggle(day, index)}
                      className={`size-[22px] rounded-[4px] border transition ${days[day]?.[index] ? 'border-brand bg-brand' : 'border-line bg-shell hover:bg-shell-2'}`} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---- الإخطارات ----------------------------------------------------------------------------------

/** One notification setting the way the platform draws it: a checkbox with its label on the same line,
 *  and the setting's own field under it. */
function NotifyRow({ checked, onChange, label, children }: {
  checked: boolean; onChange: (next: boolean) => void; label: string; children?: React.ReactNode;
}) {
  return (
    <div className="py-[6px]">
      <label className="flex cursor-pointer items-center gap-2">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 shrink-0 accent-brand" />
        <span className="text-[12.5px] text-ink">{label}</span>
      </label>
      {children && <div className="mt-1.5">{children}</div>}
    </div>
  );
}

/** The platform's own field: a filled 33px pill with no border, used by every notification setting. */
const NOTIFY_FIELD = 'h-[33px] w-full rounded-[10px] border-0 bg-[#F3F5F7] px-2.5 text-[12.5px] text-ink outline-none placeholder:text-[#C5CAD3] focus:ring-1 focus:ring-brand';

/**
 * The notification settings, each one a checkbox with its field under it, in the platform's order and
 * with its own control types: the colour always visible (not hidden behind a switch), the repeat
 * minutes, the sound and the popup seconds as their own fields, then push, email, webhook and the share
 * email. The webhook's payload title keeps its field, because the platform has one and the api stores it.
 */
function NotificationsTab() {
  const t = useT();
  const { watch, setValue, register } = useFormContext();
  const f = t.alerts.form;
  const value = watch() as unknown as RuleDraft;
  const set = (key: keyof RuleDraft, next: unknown) => setValue(key as never, next as never, { shouldDirty: true });

  return (
    <div className="space-y-1">
      <NotifyRow checked={value.colorEnabled !== false} onChange={(next) => set('colorEnabled', next)} label={f.color}>
        <div className="flex h-[33px] items-center gap-2 rounded-[10px] bg-[#F3F5F7] px-2">
          <input type="color" value={value.color ?? '#000000'} onChange={(e) => set('color', e.target.value)} aria-label={f.color}
            className="size-[18px] shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0" />
          <input value={value.color ?? '#000000'} onChange={(e) => set('color', e.target.value)} aria-label={f.color} dir="ltr"
            className="h-full min-w-0 flex-1 border-0 bg-transparent text-[12.5px] text-ink outline-none" />
        </div>
      </NotifyRow>

      <NotifyRow checked={value.notifyRepeatEnabled === true} onChange={(next) => set('notifyRepeatEnabled', next)} label={f.repeat}>
        <input type="number" min={1} max={1440} {...register('notifyRepeatMinutes', { valueAsNumber: true })} placeholder={f.repeat}
          aria-label={f.repeat} className={NOTIFY_FIELD} />
      </NotifyRow>

      <NotifyRow checked={value.soundEnabled !== false} onChange={(next) => set('soundEnabled', next)} label={f.sound}>
        <select value={value.sound ?? 'hint'} onChange={(e) => set('sound', e.target.value)} aria-label={f.sound} className={NOTIFY_FIELD}>
          <option value="hint">{f.soundHint}</option>
          <option value="beepbeep">{f.soundBeep}</option>
        </select>
      </NotifyRow>

      <NotifyRow checked={value.popupEnabled !== false} onChange={(next) => set('popupEnabled', next)} label={f.popup}>
        <select value={String(value.popupSeconds ?? 10)} onChange={(e) => set('popupSeconds', Number(e.target.value))}
          aria-label={f.popup} className={NOTIFY_FIELD}>
          {[5, 10, 15, 30].map((seconds) => <option key={seconds} value={seconds}>{f.popupSeconds(seconds)}</option>)}
        </select>
      </NotifyRow>

      <NotifyRow checked={value.pushEnabled !== false} onChange={(next) => set('pushEnabled', next)} label={f.push} />

      <NotifyRow checked={value.emailEnabled === true} onChange={(next) => set('emailEnabled', next)} label={f.email}>
        <input {...register('emails')} placeholder={f.email} aria-label={f.email} className={NOTIFY_FIELD} />
        <p className="mt-1 text-[11px] text-ink-dim">{f.emailHint}</p>
      </NotifyRow>

      <NotifyRow checked={value.webhookEnabled === true} onChange={(next) => set('webhookEnabled', next)} label={f.webhook}>
        <input {...register('webhookUrl')} placeholder={f.webhookUrl} aria-label={f.webhookUrl} className={NOTIFY_FIELD} />
        <input {...register('webhookTitle')} placeholder={f.webhookTitle} aria-label={f.webhookTitle} className={`${NOTIFY_FIELD} mt-1.5`} />
      </NotifyRow>

      <NotifyRow checked={value.shareEmailEnabled === true} onChange={(next) => set('shareEmailEnabled', next)} label={f.shareEmail}>
        <input {...register('shareEmails')} placeholder={f.shareEmail} aria-label={f.shareEmail} className={NOTIFY_FIELD} />
        <p className="mt-1 text-[11px] text-ink-dim">{f.shareEmailHint}</p>
      </NotifyRow>
    </div>
  );
}

// ---- أمر ----------------------------------------------------------------------------------------

/** The command the platform sends to the device when this rule fires. */
function CommandTab() {
  const t = useT();
  const { watch, setValue, register } = useFormContext();
  const value = watch() as unknown as RuleDraft;
  return (
    <div className="space-y-3">
      <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink">
        <input type="checkbox" checked={value.commandEnabled === true} onChange={(e) => setValue('commandEnabled', e.target.checked, { shouldDirty: true })} className="size-[15px]" />
        {t.alerts.form.commandActive}
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[12px] font-medium text-ink-dim">{t.alerts.form.commandType}</span>
        <select {...register('commandType')} className="h-[34px] w-full rounded-[8px] border border-line bg-shell px-2 text-[12.5px] text-ink outline-none focus:border-brand">
          <option value="">{t.alerts.form.chooseType}</option>
          <option value="photo">{t.alerts.form.commandType}</option>
        </select>
      </label>
    </div>
  );
}

// ---- the account's lists ------------------------------------------------------------------------

/**
 * The lists a multi-select parameter is filled from. The screen that owns them (the drivers page, the
 * zones list, the landmarks) hands them to the dialog once, and a tab reads them from here, so no tab
 * fetches anything itself and no module keeps state between dialogs.
 */
interface RuleLists {
  drivers: { key: string; label: string }[];
  zones: { key: string; label: string }[];
  poi: { key: string; label: string }[];
}

const EMPTY_LISTS: RuleLists = { drivers: [], zones: [], poi: [] };
const ListsContext = createContext<RuleLists>(EMPTY_LISTS);

function useLists(): RuleLists {
  return useContext(ListsContext);
}
