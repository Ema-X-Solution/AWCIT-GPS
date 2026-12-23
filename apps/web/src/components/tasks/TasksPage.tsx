'use client';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { tokenRole } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { LinesSkeleton } from '@/components/ui/Skeleton';
import type { Vehicle } from '@/lib/types';
import { EMPTY_DRAFT, draftFrom, toTaskBody, type Task, type TaskDraft } from '@/lib/tasks';
import type { MenuAction } from '@/components/ui/RowMenu';
import { TasksIcon } from '@/components/ui/icons';
import { TasksPanel } from './TasksPanel';
import { TaskForm } from './TaskForm';

import { useTasks } from './useTasks';

const TaskMap = dynamic(() => import('./TaskMap'), { ssr: false });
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
  const [fleet, setFleet] = useState<Vehicle[]>([]);
  const [form, setForm] = useState<FormState>(null);
  const [draft, setDraft] = useState<TaskDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [picker, setPicker] = useState(false);
  const [confirm, setConfirm] = useState<Task | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);

  useEffect(() => { api<Vehicle[]>('/vehicles').then(setFleet).catch(() => setFleet([])); }, []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(id);
  }, [toast]);

  const openCreate = () => { setDraft({ ...EMPTY_DRAFT }); setError(''); setForm({ mode: 'create' }); };
  const openEdit = (task: Task) => { setDraft(draftFrom(task)); setError(''); setForm({ mode: 'edit', task }); };
  const closeForm = () => { setForm(null); setError(''); };

  async function save() {
    if (!form) return;
    // The platform lets the save through and refuses it with a banner; this screen refuses the same
    // way, in Arabic, without a round trip that would say the same thing.
    if (!draft.pickupAddress.trim()) { setError(t.tasks.pickupRequired); return; }
    setSaving(true);
    setError('');
    try {
      const body = JSON.stringify(toTaskBody(draft));
      if (form.mode === 'edit') await api(`/tasks/${form.task.id}`, { method: 'PATCH', body });
      else await api('/tasks', { method: 'POST', body });
      refresh();
      setToast(t.tasks.saved);
      closeForm();
    } catch (e) {
      // The api answers a refused pickup address with the platform's own sentence; anything else is
      // shown as it came, because it is a bug worth seeing.
      setError(e instanceof Error ? e.message : t.common.error);
    } finally {
      setSaving(false);
    }
  }

  async function remove(task: Task) {
    await api(`/tasks/${task.id}`, { method: 'DELETE' });
    setConfirm(null);
    if (form?.mode === 'edit' && form.task.id === task.id) closeForm();
    setToast(t.tasks.deleted);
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
      <TaskMap vehicles={fleet} point={point} />

      <div className="absolute start-3 top-3 z-[1000] flex max-h-[calc(100dvh-1.5rem)] items-start">
        <TasksPanel tasks={rows} query={query} onQuery={setQuery} onAdd={isAdmin && !form ? openCreate : undefined}
          onTableView={() => router.push('/tasks/table')} menuFor={menuFor} onOpen={(task) => { if (isAdmin) openEdit(task); }}
          replacing={form !== null} folded={folded} onFold={setFolded} onBack={closeForm}>
          {form && (
            <TaskForm mode={form.mode} draft={draft} vehicles={vehicles} groups={groups}
              onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
              onPickAddress={() => setPicker(true)} onCancel={closeForm} onSave={save} saving={saving} error={error}
              canSave />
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
        onApply={(r) => setDraft((d) => ({ ...d, pickupAddress: r.address || d.pickupAddress, pickupLat: r.lat, pickupLon: r.lon }))}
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

      {toast && (
        <div role="status" className="pointer-events-none fixed bottom-6 left-1/2 z-[2100] -translate-x-1/2 rounded-[10px] bg-[#00AD5C] px-4 py-2 text-[13px] font-semibold text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
