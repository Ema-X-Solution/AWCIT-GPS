'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ALERT_RULE_TYPE_CODES, type AlertRuleType } from '@awcit/core/browser';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { notify } from '@/components/ui/toast';
import { devicesSummary, typeLabel, type AlertRule } from '@/lib/alerts';
import type { PageSize, Vehicle } from '@/lib/types';
import { ChevronIcon, FilterIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
import { RowMenu, type MenuAction } from '@/components/ui/RowMenu';
import { TablePagination } from '@/components/ui/TablePagination';

interface Props {
  vehicles: Vehicle[];
  onBack: () => void;
  onAdd: () => void;
  onEdit: (rule: AlertRule) => void;
  /** The list is also read by the panel, so a change here has to reach it. */
  onChanged: () => void;
}

/**
 * The rules list the panel's 🔔 opens: the platform's own toolbar (+ , the type filter, the device
 * filter and the search), then four columns - the green «فعال» switch, the name, the type and how
 * many devices the rule watches - and one row menu with «تعديل» and a red «حذف».
 */
export function AlertRulesPage({ vehicles, onBack, onAdd, onEdit, onChanged }: Props) {
  const t = useT();
  const r = t.alerts.rules;
  const isAdmin = tokenRole() === 'admin';
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [query, setQuery] = useState('');
  const [type, setType] = useState<AlertRuleType | ''>('');
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<AlertRule | null>(null);
  const [loading, setLoading] = useState(false);
  // The platform pages this table too, and shows the whole count in the footer.
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(20);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams();
      if (query.trim()) q.set('q', query.trim());
      if (type) q.set('type', type);
      if (vehicleIds.length) q.set('vehicles', vehicleIds.join(','));
      setRules(await api<AlertRule[]>(`/alerts/rules?${q}`));
    } catch {
      setRules([]);
    } finally {
      setLoading(false);
    }
  }, [query, type, vehicleIds]);

  useEffect(() => { void load(); }, [load]);

  async function toggle(rule: AlertRule) {
    const enabled = !rule.enabled;
    setRules((list) => list.map((x) => (x.id === rule.id ? { ...x, enabled } : x)));
    try {
      await api(`/alerts/rules/${rule.id}/enabled`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
      notify.success(enabled ? r.enabled : r.disabled);
      onChanged();
    } catch {
      setRules((list) => list.map((x) => (x.id === rule.id ? { ...x, enabled: !enabled } : x)));
      notify.error(t.common.error);
    }
  }

  async function remove(rule: AlertRule) {
    try {
      await api(`/alerts/rules/${rule.id}`, { method: 'DELETE' });
      setConfirm(null);
      notify.success(r.deleted);
      await load();
      onChanged();
    } catch {
      notify.error(t.common.error);
    }
  }

  const menuFor = (rule: AlertRule): MenuAction[] => (isAdmin ? [
    { key: 'edit', label: r.edit, icon: 'edit', onSelect: () => onEdit(rule) },
    { key: 'delete', label: r.remove, onSelect: () => setConfirm(rule) },
  ] : []);

  const vehicleNames = useMemo(() => new Map(vehicles.map((v) => [v.id, v.name])), [vehicles]);
  const totalPages = Math.max(1, Math.ceil(rules.length / pageSize));
  const current = Math.min(page, totalPages);
  const paged = rules.slice((current - 1) * pageSize, current * pageSize);

  return (
    // The same layer as the events table, and for the same reason: a full page over the shell's map.
    <div className="relative z-[1100] flex h-full min-h-0 flex-col bg-shell">
      <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-3">
        <nav className="flex min-w-0 items-center gap-1 text-[12px] text-ink-dim">
          <button type="button" onClick={onBack} className="truncate transition hover:text-brand-ink">{t.alerts.title}</button>
          <ChevronIcon className="size-3 rotate-180 rtl:rotate-0" />
          <span className="truncate text-ink">{t.alerts.table.list}</span>
        </nav>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        {/* The search sits at the start edge of the filter row, the way the platform keeps it there and
            the way the events table beside it does, and the filters follow it: the type, then the
            devices. The + stands alone at the row's far end, which is where the platform puts it. */}
        <div className="relative h-[34px] w-[212px] shrink-0 overflow-hidden rounded-[20px] border border-[#DDE3E8] bg-[#F3F5F7]">
          <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder={r.search} aria-label={r.search}
            className="h-full w-full border-0 bg-[#F3F5F7] ps-[33px] pe-2 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
          <SearchIcon className="pointer-events-none absolute start-[13px] top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
        </div>
        <TypeFilter value={type} onChange={(next) => { setType(next); setPage(1); }} />
        <VehicleFilter vehicles={vehicles} value={vehicleIds} onChange={(next) => { setVehicleIds(next); setPage(1); }} />
        {vehicleIds.length > 0 && (
          <span className="text-[11px] text-ink-dim">
            {vehicleIds.map((id) => vehicleNames.get(id) ?? id).join('، ')}
          </span>
        )}
        {isAdmin && (
          <button type="button" onClick={onAdd} aria-label={r.add} title={r.add}
            className="ms-auto grid h-[30px] w-[38px] shrink-0 place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
            <PlusIcon className="size-3.5" />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="text-ink-dim">
              <th className="h-[35px] w-[110px] border-b border-line px-1 text-start font-medium">{r.active}</th>
              <th className="h-[35px] border-b border-line px-1 text-start font-medium">{r.name}</th>
              <th className="h-[35px] border-b border-line px-1 text-start font-medium">{r.type}</th>
              <th className="h-[35px] border-b border-line px-1 text-start font-medium">{r.devices}</th>
              <th className="h-[35px] w-10 border-b border-line px-1" />
            </tr>
          </thead>
          <tbody>
            {rules.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center">
                  <SearchIcon className="mx-auto mb-2 size-8 text-[#C9D1DC]" />
                  <p className="text-ink-dim">{loading ? '…' : r.empty}</p>
                </td>
              </tr>
            )}
            {paged.map((rule) => (
              <tr key={rule.id} className="h-[34px] hover:bg-shell-2">
                <td className="border-b border-line px-1">
                  {/* The platform draws the state as a green «فعال» badge; it is still the control that
                      switches the rule, so it stays a button and keeps its spoken state. */}
                  <button type="button" onClick={() => toggle(rule)} disabled={!isAdmin} aria-pressed={rule.enabled}
                    aria-label={`${r.active} ${rule.name}`}
                    className={`inline-flex h-[20px] items-center rounded-[4px] px-2 text-[10.5px] font-semibold text-white transition disabled:cursor-not-allowed ${rule.enabled ? 'bg-[#12A150] hover:bg-[#0F8C45]' : 'bg-[#AAB3C0] hover:bg-[#98A2B3]'}`}>
                    {r.active}
                  </button>
                </td>
                <td className="border-b border-line px-1 text-ink">{rule.name}</td>
                <td className="border-b border-line px-1 text-ink-dim">{typeLabel(t, rule.type)}</td>
                <td className="border-b border-line px-1 text-ink-dim tabular-nums" title={devicesSummary(t, rule.deviceIds.length)}>
                  {rule.deviceIds.length}
                </td>
                <td className="border-b border-line px-1">
                  <RowMenu label={r.options} soonLabel={t.nav.soon} items={menuFor(rule)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <TablePagination page={current} totalPages={totalPages} total={rules.length} pageSize={pageSize} showJump={false}
        onPage={setPage} onPageSize={(size) => { setPageSize(size); setPage(1); }} />

      {confirm && (
        <div className="fixed inset-0 z-[20000] grid place-items-center bg-navy-950/55 p-4" onMouseDown={() => setConfirm(null)}>
          <div role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-shell p-4 shadow-2xl ring-1 ring-line">
            <h2 className="mb-2 text-[15px] font-bold text-ink">{r.deleteTitle}</h2>
            <p className="text-sm text-ink">{r.deleteBody}</p>
            <div className="mt-4 flex items-center gap-2">
              <button type="button" onClick={() => remove(confirm)}
                className="h-[34px] rounded-[8px] bg-brand px-4 text-[12px] font-bold text-white transition hover:bg-brand-strong">{r.confirm}</button>
              <button type="button" onClick={() => setConfirm(null)}
                className="h-[34px] rounded-[8px] border border-brand px-4 text-[12px] font-bold text-brand-ink transition hover:bg-brand-soft">{r.cancel}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The «مع الأجهزة» filter, the same checklist the events table uses. */
/**
 * «نوع التنبيه»: the device filter's twin - one 30px button, one panel. A native <select> takes the
 * width of its longest option and drops a list as long as its options, which hangs past the screen
 * on this row, so the chooser is a button with a panel that stops at 320px and scrolls inside itself.
 */
function TypeFilter({ value, onChange }: { value: AlertRuleType | ''; onChange: (next: AlertRuleType | '') => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const options: (AlertRuleType | '')[] = ['', ...ALERT_RULE_TYPE_CODES];
  return (
    <div className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="listbox" aria-label={t.alerts.rules.chooseType}
        className="flex h-[30px] max-w-[170px] items-center gap-1.5 rounded-[8px] border border-line bg-shell px-2.5 text-[12px] text-ink-dim transition hover:bg-shell-2">
        <span className="truncate">{value ? t.alerts.type[value] : t.alerts.rules.chooseType}</span>
        <ChevronIcon className="size-3 shrink-0" />
      </button>
      {open && (
        <>
          {/* A click anywhere else closes the list, the way the device filter beside it does. */}
          <button type="button" aria-label={t.common.close} className="fixed inset-0 z-20 cursor-default" onClick={() => setOpen(false)} />
          <ul role="listbox" aria-label={t.alerts.rules.chooseType}
            className="absolute start-0 top-[34px] z-30 max-h-[320px] w-[220px] overflow-y-auto rounded-[10px] bg-shell p-1 shadow-lg ring-1 ring-line">
            {options.map((code) => (
              <li key={code || 'all'}>
                <button type="button" role="option" aria-selected={value === code}
                  onClick={() => { onChange(code); setOpen(false); }}
                  className={`flex h-[30px] w-full items-center rounded-[6px] px-2 text-start text-[12px] transition hover:bg-shell-2 ${value === code ? 'font-semibold text-brand-ink' : 'text-ink'}`}>
                  {code ? t.alerts.type[code] : t.alerts.rules.chooseType}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function VehicleFilter({ vehicles, value, onChange }: { vehicles: Vehicle[]; value: string[]; onChange: (next: string[]) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const shown = vehicles.filter((v) => v.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex h-[30px] items-center gap-1.5 rounded-[8px] border border-line bg-shell px-2.5 text-[12px] text-ink-dim">
        <FilterIcon className="size-3.5" />
        <span className="max-w-[140px] truncate">{value.length ? `${t.alerts.rules.withDevices} (${value.length})` : t.alerts.rules.withDevices}</span>
        <ChevronIcon className="size-3" />
      </button>
      {open && (
        <>
          {/* A click anywhere else closes the list, without a listener on the document for a popup
              that is open for a second. */}
          <button type="button" aria-label={t.common.close} className="fixed inset-0 z-20 cursor-default" onClick={() => setOpen(false)} />
          <div className="absolute start-0 top-[34px] z-30 w-[240px] rounded-[10px] bg-shell p-2 shadow-lg ring-1 ring-line">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.alerts.form.search} aria-label={t.alerts.form.search}
              className="mb-1 h-[28px] w-full rounded-[6px] bg-shell-2 px-2 text-[12px] text-ink outline-none placeholder:text-ink-dim" />
            <div className="mb-1 flex items-center gap-2 text-[11.5px] font-semibold text-brand">
              <button type="button" onClick={() => onChange([...new Set([...value, ...shown.map((v) => v.id)])])}>{t.alerts.form.selectAll}</button>
              <span className="h-3 w-px bg-line" aria-hidden />
              <button type="button" onClick={() => onChange([])}>{t.alerts.form.clearAll}</button>
            </div>
            <ul className="max-h-[200px] overflow-y-auto">
              {shown.map((v) => {
                const on = value.includes(v.id);
                return (
                  <li key={v.id}>
                    <label className="flex h-[28px] cursor-pointer items-center gap-2 rounded-[6px] px-1 text-[12px] text-ink hover:bg-shell-2">
                      <input type="checkbox" checked={on} onChange={() => onChange(on ? value.filter((id) => id !== v.id) : [...value, v.id])} className="size-[14px]" />
                      <span className="truncate">{v.name}</span>
                    </label>
                  </li>
                );
              })}
              {shown.length === 0 && <li className="px-1 py-2 text-[12px] text-ink-dim">{t.alerts.rules.empty}</li>}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
