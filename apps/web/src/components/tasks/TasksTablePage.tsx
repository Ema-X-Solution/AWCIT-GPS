'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { TableSkeleton } from '@/components/ui/Skeleton';
import type { PageSize } from '@/lib/types';
import {
  STATUS_COLOR, TASK_STATUSES, formatTaskTime, priorityLabel, statusLabel, type Task, type TaskGroup, type TaskStatus,
} from '@/lib/tasks';
import { CheckIcon, CloseIcon, FilterIcon, PlusIcon, SearchIcon, TasksIcon, UploadIcon } from '@/components/ui/icons';
import { RowMenu, type MenuAction } from '@/components/ui/RowMenu';
import { TablePagination } from '@/components/ui/TablePagination';
import { Modal } from '@/components/ui/Modal';
import { useTasks } from './useTasks';
import { FormActions, readError, useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';

type Tab = 'tasks' | 'groups';

/** A small checklist popup, drawn like the platform's own «يختار ...» filters. */
function FilterMenu({ label, options, selected, onApply }: {
  label: string;
  options: { value: string; text: string }[];
  selected: string[];
  onApply: (values: string[]) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(selected);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={box} className="relative h-[34px] w-[150px] shrink-0">
      <button type="button" onClick={() => { setDraft(selected); setOpen((o) => !o); }} aria-expanded={open}
        className="flex h-[34px] w-full items-center gap-1.5 rounded-[10px] border border-line bg-shell px-3 text-[12px] font-medium text-ink-dim">
        <span className="min-w-0 flex-1 truncate text-start">{selected.length ? `${label} (${selected.length})` : label}</span>
        <svg viewBox="0 0 24 24" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="absolute end-0 top-[38px] z-30 w-[220px] rounded-[10px] bg-shell p-2 shadow-[0_10px_30px_rgba(10,21,48,0.18)] ring-1 ring-line">
          <ul className="max-h-[210px] overflow-y-auto">
            {options.map((o) => {
              const on = draft.includes(o.value);
              return (
                <li key={o.value}>
                  <button type="button" onClick={() => setDraft((d) => (on ? d.filter((x) => x !== o.value) : [...d, o.value]))}
                    className="flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-start text-[12px] text-ink hover:bg-shell-2">
                    <span className={`grid size-[14px] shrink-0 place-items-center rounded-[3px] border ${on ? 'border-brand bg-brand text-white' : 'border-line'}`}>
                      {on && <CheckIcon className="size-[10px]" />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{o.text}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
            <button type="button" onClick={() => setDraft(options.map((o) => o.value))} className="text-[12px] text-ink-dim hover:text-ink">{t.tasks.selectAll}</button>
            <div className="flex items-center gap-1.5">
              <button type="button" onClick={() => setOpen(false)} className="h-[28px] rounded-[6px] border border-line px-2 text-[12px] text-ink">{t.tasks.cancel}</button>
              <button type="button" onClick={() => { onApply(draft); setOpen(false); }}
                className="h-[28px] rounded-[6px] border border-[#0aa5ca] px-2 text-[12px] font-medium text-[#0aa5ca]">{t.tasks.addressApply}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * «مهام» as the platform's full page: two tabs, the toolbar with the import and the +, the search and
 * the two filters, then the table with its own columns and the page footer. The groups tab lists the
 * groups with the number of tasks under each, and its + opens the one-field dialog.
 */
export function TasksTablePage() {
  const t = useT();
  const isAdmin = tokenRole() === 'admin';
  const [tab, setTab] = useState<Tab>('tasks');
  const [pageSize, setPageSize] = useState<PageSize>(20);
  const { rows, total, groups, vehicles, query, setQuery, vehicleIds, setVehicleIds, statuses, setStatuses, page, setPage, loading, failed, refresh, reloadGroups } = useTasks({ paged: true, pageSize });
  const [confirm, setConfirm] = useState<Task | null>(null);
  const [groupDialog, setGroupDialog] = useState<{ group: TaskGroup | null } | null>(null);
  // The group's one field lives in a store like every other form on the branch; the dialog's open
  // state and the row it is editing stay here.
  const groupRules = useMemo(() => z.object({ name: z.string().trim().min(1, t.common.nameRequired) }), [t.common.nameRequired]);
  const groupForm = useZodForm(groupRules, { defaultValues: { name: '' } });
  const { register: registerGroup, reset: resetGroup, handleSubmit: submitGroup, formState: groupState } = groupForm;
  const [importOpen, setImportOpen] = useState(false);
  // The import's two fields live in a store as well; only the file's name and the server's answer
  // stay here, because one is a label and the other is the result panel.
  const [fileName, setFileName] = useState('');
  const [importResult, setImportResult] = useState<{ created: number; errors: { line: number; message: string }[] } | null>(null);
  const importRules = useMemo(() => z.object({
    csv: z.string().min(1, t.tasks.importFileRequired),
    hasHeader: z.boolean(),
  }), [t.tasks.importFileRequired]);
  const importForm = useZodForm(importRules, { defaultValues: { csv: '', hasHeader: true } });
  const { register: registerImport, reset: resetImport, setValue: setImportValue, watch: watchImport,
    handleSubmit: submitImport, formState: importState } = importForm;
  const hasHeader = watchImport('hasHeader');

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const deviceOptions = useMemo(() => vehicles.map((v) => ({ value: v.id, text: v.name })), [vehicles]);
  const statusOptions = useMemo(() => TASK_STATUSES.map((s) => ({ value: s, text: statusLabel(t.tasks, s) })), [t]);

  async function remove(task: Task) {
    await api(`/tasks/${task.id}`, { method: 'DELETE' });
    setConfirm(null);
    notify.success(t.tasks.deleted);
    refresh();
  }

  const saveGroup = submitGroup(async (values) => {
    try {
      const name = values.name.trim();
      if (groupDialog?.group) await api(`/tasks/groups/${groupDialog.group.id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
      else await api('/tasks/groups', { method: 'POST', body: JSON.stringify({ name }) });
      notify.success(t.tasks.saved);
      setGroupDialog(null);
      resetGroup({ name: '' });
      reloadGroups();
    } catch (e) {
      notify.error(e instanceof Error && e.message ? e.message : t.common.error);
    }
  });

  const runImport = submitImport(async (values) => {
    try {
      const answer = await api<{ created: number; errors: { line: number; message: string }[] }>('/tasks/import', {
        method: 'POST', body: JSON.stringify({ csv: values.csv, hasHeader: values.hasHeader }),
      });
      setImportResult(answer);
      notify.success(t.tasks.imported(answer.created));
      refresh();
      reloadGroups();
    } catch (e) {
      notify.error(e instanceof Error && e.message ? e.message : t.common.error);
    }
  });

  const menuFor = (task: Task): MenuAction[] => (isAdmin ? [
    { key: 'edit', label: t.tasks.menuEdit, icon: 'edit', href: `/tasks?edit=${task.id}` },
    { key: 'delete', label: t.tasks.menuDelete, onSelect: () => setConfirm(task) },
  ] : []);

  return (
    <div className="flex h-full min-h-0 flex-col bg-shell">
      {/* The two tabs, on the platform's own strip. */}
      <div className="flex h-[52px] shrink-0 items-stretch gap-1 border-b border-line px-3">
        {([['tasks', t.tasks.tableTab], ['groups', t.tasks.groupsTab]] as [Tab, string][]).map(([key, text]) => (
          <button key={key} type="button" onClick={() => setTab(key)} data-testid={`tab-${key}`}
            className={`relative px-4 text-[13px] font-medium transition ${tab === key ? 'text-brand' : 'text-ink-dim hover:text-ink'}`}>
            {text}
            {tab === key && <span className="absolute inset-x-2 bottom-0 h-[3px] rounded-t bg-brand" />}
          </button>
        ))}
        <Link href="/tasks" className="ms-auto flex items-center gap-1.5 self-center text-[12px] text-ink-dim hover:text-brand">
          <TasksIcon className="size-4" />{t.tasks.title}
        </Link>
      </div>

      {/* The filters open the row at its start edge and the actions that change something close it
          at the other end, the way the platform's own table pages lay it out - the alerts rules page
          has drawn it this way since it was matched to the reference. */}
      <div className="flex flex-wrap items-center gap-2 px-3 pb-3 pt-3">
        <div className="relative h-[34px] w-[250px] shrink-0 max-sm:w-full">
          <SearchIcon className="pointer-events-none absolute start-[11px] top-1/2 size-3 -translate-y-1/2 text-muted" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.tasks.search} aria-label={t.tasks.search}
            className="h-[34px] w-full rounded-[10px] bg-shell-2 ps-[30px] pe-3 text-[12px] font-medium text-ink outline-none placeholder:text-muted" />
        </div>
        {tab === 'tasks' && (
          <>
            <FilterMenu label={t.tasks.devicePlaceholder} options={deviceOptions} selected={vehicleIds} onApply={(v) => { setVehicleIds(v); setPage(1); }} />
            <FilterMenu label={t.tasks.statusPlaceholder} options={statusOptions} selected={statuses} onApply={(v) => { setStatuses(v as TaskStatus[]); setPage(1); }} />
          </>
        )}
        <button type="button" aria-label={t.tasks.filter} title={t.tasks.filter}
          className="grid h-[34px] w-[36px] place-items-center rounded-[8px] border border-line text-ink-dim hover:bg-shell-2">
          <FilterIcon className="size-4" />
        </button>

        {isAdmin && (
          <div className="ms-auto flex items-center gap-2">
            {tab === 'tasks' && (
              <button type="button" onClick={() => { setImportOpen(true); setImportResult(null); setFileName(''); resetImport({ csv: '', hasHeader }); }}
                aria-label={t.tasks.import} title={t.tasks.import} data-testid="task-import"
                className="grid h-[34px] w-[52px] shrink-0 place-items-center rounded-lg border border-[#0aa5ca] text-[#0aa5ca] transition hover:bg-[#e8f7fb]">
                <UploadIcon className="size-[15px]" />
              </button>
            )}
            <button type="button" onClick={() => { resetGroup({ name: '' }); setGroupDialog({ group: null }); }}
              aria-label={tab === 'tasks' ? t.tasks.addTitle : t.tasks.groupDialogTitle} data-testid="task-table-add"
              className="flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg bg-[#0aa5ca] px-3 text-[12px] font-semibold text-white transition hover:bg-[#0a94b8]">
              <PlusIcon className="size-[14px]" />
              <span>{tab === 'tasks' ? t.tasks.addTitle : t.tasks.groupShort}</span>
            </button>
          </div>
        )}
      </div>

      <div className="min-w-0 flex-1 overflow-auto">
        {tab === 'tasks' ? (
          <table className="w-full border-collapse border-b border-line text-[12px] text-[#30313d]">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="h-[35px] w-[36px] border-y border-line bg-shell" />
                <th className="h-[35px] border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{t.tasks.titleField}</th>
                <th className="h-[35px] border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{t.tasks.device}</th>
                <th className="h-[35px] border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{t.tasks.status}</th>
                <th className="h-[35px] border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{t.tasks.priority}</th>
                <th className="h-[35px] border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{t.tasks.invoiceNo}</th>
                <th className="h-[35px] w-[36px] border-y border-line bg-shell" />
              </tr>
            </thead>
            <tbody>
              {rows.map((task) => (
                <tr key={task.id} className="h-[32px] hover:bg-[#F3F5F7]" data-testid="task-row">
                  <td className="px-2"><input type="checkbox" aria-label={task.title ?? task.pickupAddress} className="size-[14px] rounded border-line" /></td>
                  <td className="max-w-[320px] truncate px-2">{task.title?.trim() || task.pickupAddress}</td>
                  <td className="max-w-[220px] truncate px-2 text-ink-dim">{task.vehicleName ?? '—'}</td>
                  <td className="px-2">
                    <span className="rounded-[6px] px-2 py-[2px] text-[11px] font-medium text-white" style={{ backgroundColor: STATUS_COLOR[task.status] }}>
                      {statusLabel(t.tasks, task.status)}
                    </span>
                  </td>
                  <td className="px-2">{priorityLabel(t.tasks, task.priority)}</td>
                  <td className="max-w-[160px] truncate px-2 text-ink-dim">{task.invoiceNo ?? '—'}</td>
                  <td className="px-1">
                    <RowMenu label={t.tasks.menu} soonLabel={t.nav.soon} items={menuFor(task)}
                      triggerClassName="grid size-6 place-items-center rounded text-ink-dim hover:bg-shell-2 hover:text-ink" iconClassName="size-[13px]" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full border-collapse border-b border-line text-[12px] text-[#30313d]">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className="h-[35px] border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{t.tasks.groupColumn}</th>
                <th className="h-[35px] border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{t.tasks.groupDeviceColumn}</th>
                <th className="h-[35px] border-y border-line bg-shell px-2 text-start text-[12px] font-medium">{t.tasks.groupTasksColumn}</th>
                <th className="h-[35px] w-[36px] border-y border-line bg-shell" />
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={group.id} className="h-[32px] hover:bg-[#F3F5F7]">
                  <td className="px-2">{group.name}</td>
                  <td className="px-2 text-ink-dim">—</td>
                  <td className="px-2">{group.taskCount}</td>
                  <td className="px-1">
                    <RowMenu label={t.tasks.menu} soonLabel={t.nav.soon}
                      items={[{ key: 'edit', label: t.tasks.menuEdit, icon: 'edit', onSelect: () => { resetGroup({ name: group.name }); setGroupDialog({ group }); } }]}
                      triggerClassName="grid size-6 place-items-center rounded text-ink-dim hover:bg-shell-2 hover:text-ink" iconClassName="size-[13px]" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'tasks' && loading && rows.length === 0 && (
          <table className="w-full border-collapse text-[12px]">
            <tbody><TableSkeleton columns={5} rows={6} rowHeight={30} /></tbody>
          </table>
        )}

        {((tab === 'tasks' && rows.length === 0 && !loading) || (tab === 'groups' && groups.length === 0)) && (
          <div className="flex h-[220px] flex-col items-center justify-center gap-2 text-center">
            <SearchIcon className="size-10 text-[#C5CAD3]" />
            <p className="text-[14px] text-[#AAB3C0]">{t.tasks.empty}</p>
          </div>
        )}
        {failed && <p role="alert" className="px-3 py-2 text-[12px] text-[#C0272D]">{t.common.error}</p>}
      </div>

      {tab === 'tasks' && (
        <TablePagination page={page} totalPages={totalPages} total={total} pageSize={pageSize}
          onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} />
      )}

      {confirm && (
        <Modal open title={t.tasks.confirmTitle} onClose={() => setConfirm(null)} closeLabel={t.tasks.close} frame="form" width="max-w-[420px]">
          <div className="px-4 pb-4">
            <p className="mb-4 text-[13px] text-ink">{t.tasks.confirmBody}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirm(null)}
                className="h-[34px] min-w-[64px] rounded-[8px] border border-[#0aa5ca] px-4 text-[12px] font-medium text-[#0aa5ca]">{t.tasks.cancel}</button>
              <button type="button" onClick={() => void remove(confirm)} data-testid="task-delete-confirm"
                className="h-[34px] min-w-[64px] rounded-[8px] bg-[#0aa5ca] px-4 text-[12px] font-medium text-white">{t.tasks.confirmYes}</button>
            </div>
          </div>
        </Modal>
      )}

      <Modal open={!!groupDialog} title={t.tasks.groupDialogTitle} onClose={() => setGroupDialog(null)} closeLabel={t.tasks.close} frame="form" width="max-w-[560px]">
        <form className="px-4 pb-4" onSubmit={(e) => { e.preventDefault(); void saveGroup(); }}>
          <label className="mb-1 block text-[12px] font-medium text-ink" htmlFor="group-name">{t.tasks.groupName}</label>
          <input id="group-name" {...registerGroup('name')} placeholder={t.tasks.groupNamePlaceholder}
            className="h-[34px] w-full rounded-[10px] border border-line bg-shell px-3 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand" />
          {readError(groupState.errors, 'name') && (
            <p className="mt-1 text-[11px] font-medium text-danger">{readError(groupState.errors, 'name')}</p>
          )}
          <div className="mt-4">
            <FormActions submitLabel={t.tasks.save} cancelLabel={t.tasks.cancel} onCancel={() => setGroupDialog(null)}
              submitting={groupState.isSubmitting} submitTestId="group-save" />
          </div>
        </form>
      </Modal>

      <Modal open={importOpen} title={t.tasks.import} onClose={() => setImportOpen(false)} closeLabel={t.tasks.close} frame="form" width="max-w-[620px]"
        headerIcon={<UploadIcon className="size-4 text-brand" />}>
        <form className="px-4 pb-4" onSubmit={(e) => { e.preventDefault(); void runImport(); }}>
          <p className="mb-1 text-[12px] font-medium text-ink">{t.tasks.importFile}</p>
          <label className="flex h-[64px] cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-dashed border-line text-[12px] text-ink-dim">
            <UploadIcon className="size-4" />
            <span>{fileName || t.tasks.importDrop}</span>
            <input type="file" accept=".csv,text/csv" className="hidden" data-testid="import-file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setFileName(file.name);
                void file.text().then((text) => setImportValue('csv', text, { shouldValidate: true }));
              }} />
          </label>
          {readError(importState.errors, 'csv') && (
            <p className="mt-1 text-[11px] font-medium text-danger">{readError(importState.errors, 'csv')}</p>
          )}
          <p className="mt-2 rounded-[8px] bg-[#EAF6FE] px-3 py-2 text-[12px] text-[#0a5f7a]">{t.tasks.importHint}</p>
          <label className="mt-3 flex items-center justify-end gap-2 text-[12px] text-ink">
            <input type="checkbox" {...registerImport('hasHeader')} className="size-[14px] accent-[#0aa5ca]" />
            {t.tasks.importMapColumns}
          </label>
          {importResult && (
            <div className="mt-2 max-h-[120px] overflow-y-auto rounded-[8px] bg-shell-2 p-2 text-[12px] text-ink">
              <p>{t.tasks.imported(importResult.created)}</p>
              {importResult.errors.map((e, i) => <p key={i} className="text-[#C0272D]">{e.line ? `${e.line}: ` : ''}{e.message}</p>)}
            </div>
          )}
          <div className="mt-4">
            <FormActions submitLabel={t.tasks.import} cancelLabel={t.tasks.cancel} onCancel={() => setImportOpen(false)}
              submitting={importState.isSubmitting} submitTestId="import-run" />
          </div>
        </form>
      </Modal>

    </div>
  );
}
