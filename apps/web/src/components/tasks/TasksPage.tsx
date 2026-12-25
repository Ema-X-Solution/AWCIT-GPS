'use client';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { LinesSkeleton } from '@/components/ui/Skeleton';
import { EMPTY_DRAFT, draftFrom, taskSchema, toTaskBody, type Task } from '@/lib/tasks';
import type { MenuAction } from '@/components/ui/RowMenu';
import { FormProvider, useZodForm } from '@/components/ui/form';
import { notify } from '@/components/ui/toast';
import { TasksIcon } from '@/components/ui/icons';
import { TasksPanel } from './TasksPanel';
import { TaskForm } from './TaskForm';
// Leaflet touches `window`, so the pin only loads in the browser.
const TaskPinLayer = dynamic(() => import('./TaskPinLayer').then((m) => m.TaskPinLayer), { ssr: false });

import { useTasks } from './useTasks';
import { apiErrorMessage } from '@/lib/api-error';

// Leaflet touches `window`, and the picker draws a map of its own: it only loads in the browser.
const AddressPicker = dynamic(() => import('./AddressPicker').then((m) => m.AddressPicker), { ssr: false });

type FormState = { mode: 'create' } | { mode: 'edit'; task: Task } | null;

/**
 * The tasks screen, laid out the way the platform lays it out: the live map fills the screen and the
 * tasks panel floats over it. The + opens the form inside that same panel, the ≡ opens the full page
 * with the table, and the card's ⋮ edits or deletes the task it belongs to.
 */
export function TasksPage() {
  const t = useT();
  const router = useRouter();
  const isAdmin = tokenRole() === 'admin';
  const { rows, groups, vehicles, query, setQuery, loading, failed, refresh } = useTasks();
  const [form, setForm] = useState<FormState>(null);
  const [picker, setPicker] = useState(false);
  const [confirm, setConfirm] = useState<Task | null>(null);
  const [folded, setFolded] = useState(false);

  const pickupRequired = t.tasks.pickupRequired;
  const rules = useMemo(() => taskSchema(pickupRequired), [pickupRequired]);
  const taskForm = useZodForm(rules, { defaultValues: EMPTY_DRAFT });
  const { watch, setValue, reset, handleSubmit } = taskForm;
  const draft = watch();

  const openCreate = () => { reset({ ...EMPTY_DRAFT }); setForm({ mode: 'create' }); };
  const openEdit = (task: Task) => { reset(draftFrom(task)); setForm({ mode: 'edit', task }); };
  const closeForm = () => setForm(null);

  const save = handleSubmit(async (values) => {
    if (!form) return;
    try {
      const body = JSON.stringify(toTaskBody(values));
      if (form.mode === 'edit') await api(`/tasks/${form.task.id}`, { method: 'PATCH', body });
      else await api('/tasks', { method: 'POST', body });
      refresh();
      notify.success(t.tasks.saved);
      closeForm();
    } catch (e) {
      // The api answers a refused pickup address with the platform's own sentence; anything else is
      // shown as it came, because it is a bug worth seeing.
      notify.error(apiErrorMessage(e, t));
    }
  });

  async function remove(task: Task) {
    await api(`/tasks/${task.id}`, { method: 'DELETE' });
    setConfirm(null);
    if (form?.mode === 'edit' && form.task.id === task.id) closeForm();
    notify.success(t.tasks.deleted);
    refresh();
  }

  const menuFor = (task: Task): MenuAction[] => (isAdmin ? [
    { key: 'edit', label: t.tasks.menuEdit, icon: 'edit', onSelect: () => openEdit(task) },
    { key: 'delete', label: t.tasks.menuDelete, onSelect: () => setConfirm(task) },
  ] : []);

  const point = form?.mode === 'edit' && form.task.pickupLat !== null && form.task.pickupLon !== null
    ? { lat: form.task.pickupLat, lon: form.task.pickupLon }
    : draft.pickupLat !== null && draft.pickupLon !== null ? { lat: draft.pickupLat, lon: draft.pickupLon } : null;

  return (
    <div className="relative h-full w-full">
      {/* The pickup point on the shell's own map: the same map and the same cars as the vehicles
          screen, with this screen's one pin over them. */}
      <TaskPinLayer point={point} />

      <div className="absolute start-3 top-3 z-[1000] flex max-h-[calc(100dvh-1.5rem)] items-start">
        <TasksPanel tasks={rows} query={query} onQuery={setQuery} onAdd={isAdmin && !form ? openCreate : undefined}
          onTableView={() => router.push('/tasks/table')} menuFor={menuFor} onOpen={(task) => { if (isAdmin) openEdit(task); }}
          replacing={form !== null} folded={folded} onFold={setFolded} onBack={closeForm}>
          {form && (
            <FormProvider {...taskForm}>
              <TaskForm mode={form.mode} vehicles={vehicles} groups={groups}
                onPickAddress={() => setPicker(true)} onCancel={closeForm} onSave={() => { void save(); }} />
            </FormProvider>
          )}
        </TasksPanel>
      </div>

      {loading && rows.length === 0 && !form && (
        <div className="pointer-events-none absolute start-3 top-3 z-[1000] w-[280px] rounded-[10px] bg-shell p-3 shadow-lg ring-1 ring-line"
          aria-busy="true">
          <LinesSkeleton lines={4} />
        </div>
      )}
      {failed && (
        <div className="absolute inset-x-0 bottom-6 z-[1100] flex justify-center">
          <div role="alert" className="flex items-center gap-2 rounded-[10px] bg-[#FDECEC] px-3 py-2 text-[12px] font-medium text-[#C0272D] shadow-lg">
            {t.common.error}
            <button type="button" onClick={refresh} className="rounded px-2 py-0.5 underline">{t.common.retry}</button>
          </div>
        </div>
      )}

      <AddressPicker open={picker} point={point}
        onApply={(r) => {
          setValue('pickupAddress', r.address || draft.pickupAddress, { shouldDirty: true });
          setValue('pickupLat', r.lat, { shouldDirty: true });
          setValue('pickupLon', r.lon, { shouldDirty: true });
        }}
        onClose={() => setPicker(false)} />

      {confirm && (
        <div className="fixed inset-0 z-[20000] grid place-items-center bg-navy-950/55 p-4" onMouseDown={() => setConfirm(null)}>
          <div role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}
            className="w-full max-w-[420px] rounded-2xl bg-shell shadow-2xl ring-1 ring-line">
            <div className="flex h-12 items-center gap-2 border-b border-line px-4">
              <h2 className="flex-1 text-[15px] font-semibold text-ink">{t.tasks.confirmTitle}</h2>
              <TasksIcon className="size-4 text-[#E5484D]" />
            </div>
            <p className="px-4 py-5 text-[13px] text-ink">{t.tasks.confirmBody}</p>
            <div className="flex justify-end gap-2 px-4 pb-4">
              <button type="button" onClick={() => setConfirm(null)}
                className="h-[34px] min-w-[64px] rounded-[8px] border border-[#0aa5ca] px-4 text-[12px] font-medium text-[#0aa5ca]">{t.tasks.cancel}</button>
              <button type="button" onClick={() => void remove(confirm)} data-testid="task-delete-confirm"
                className="h-[34px] min-w-[64px] rounded-[8px] bg-[#0aa5ca] px-4 text-[12px] font-medium text-white">{t.tasks.confirmYes}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
