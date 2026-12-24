'use client';
import { useT } from '@/lib/i18n';
import type { TaskGroup, TaskDraft, TaskKind, TaskPriority, TaskStatus } from '@/lib/tasks';
import { TASK_PRIORITIES, TASK_STATUSES, priorityLabel, statusLabel } from '@/lib/tasks';
import { CalendarIcon, CloseIcon, PinIcon } from '@/components/ui/icons';

const field = 'h-[32px] w-full rounded-[10px] border border-line bg-shell px-3 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand';
const label = 'mb-[3px] block text-[11.5px] font-medium text-ink';

interface Props {
  mode: 'create' | 'edit';
  draft: TaskDraft;
  vehicles: { id: string; name: string }[];
  groups: TaskGroup[];
  onChange: (patch: Partial<TaskDraft>) => void;
  onPickAddress: () => void;
  onCancel: () => void;
  onSave: () => void;
  saving: boolean;
  error: string;
  canSave: boolean;
}

/**
 * «مهمة»: the platform's task form, field for field and in its order.
 *
 * جهاز → العنوان → (الحالة, on the edit form only) → رقم الفاتورة and أفضلية side by side → مجموعة
 * المهام → the Location / Pick up–Delivery control → عنوان الاستلام (the one required field, with the
 * map picker behind its button) → وقت الاستلام with «تغيير الحالة التلقائية» → عنوان التسليم → موعد
 * التسليم → تعليق. The two buttons at the bottom are حفظ and إلغاء.
 *
 * The refusal is the platform's own sentence, in Arabic instead of the raw translation key it shows
 * there: «عنوان الاستلام مطلوب».
 */
export function TaskForm({ mode, draft, vehicles, groups, onChange, onPickAddress, onCancel, onSave, saving, error, canSave }: Props) {
  const t = useT();
  const pickupMissing = error === t.tasks.pickupRequired;

  return (
    <form className="flex min-h-0 flex-1 flex-col overflow-hidden" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2.5">
        {error && (
          <p role="alert" className="rounded-[8px] bg-[#FDECEC] px-3 py-2 text-[12px] font-medium text-[#C0272D]">{error}</p>
        )}

        <div>
          <label className={label} htmlFor="task-device">{t.tasks.device}</label>
          <select id="task-device" value={draft.vehicleId} onChange={(e) => onChange({ vehicleId: e.target.value })} className={field}>
            <option value="">{t.tasks.devicePlaceholder}</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </div>

        <div>
          <label className={label} htmlFor="task-title">{t.tasks.titleField}</label>
          <input id="task-title" value={draft.title} onChange={(e) => onChange({ title: e.target.value })}
            placeholder={t.tasks.titlePlaceholder} className={field} />
        </div>

        {mode === 'edit' && (
          <div>
            <label className={label} htmlFor="task-status">{t.tasks.status}</label>
            <select id="task-status" value={draft.status} onChange={(e) => onChange({ status: e.target.value as TaskStatus })} className={field}>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(t.tasks, s)}</option>)}
            </select>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={label} htmlFor="task-invoice">{t.tasks.invoiceNo}</label>
            <input id="task-invoice" value={draft.invoiceNo} onChange={(e) => onChange({ invoiceNo: e.target.value })}
              placeholder={t.tasks.invoiceNoPlaceholder} className={field} />
          </div>
          <div>
            <label className={label} htmlFor="task-priority">{t.tasks.priority}</label>
            <select id="task-priority" value={draft.priority} onChange={(e) => onChange({ priority: e.target.value as TaskPriority })} className={field}>
              {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{priorityLabel(t.tasks, p)}</option>)}
            </select>
          </div>
        </div>

        <div>
          <label className={label} htmlFor="task-group">{t.tasks.group}</label>
          <select id="task-group" value={draft.groupId} onChange={(e) => onChange({ groupId: e.target.value })} className={field}>
            <option value="">{t.tasks.groupPlaceholder}</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </div>

        {/* The platform's segmented control: two halves, the chosen one white. */}
        <div className="flex h-[34px] items-center rounded-[8px] bg-[#F3F5F7] p-[3px]" role="tablist">
          {([['location', t.tasks.tabLocation], ['pickup_delivery', t.tasks.tabPickupDelivery]] as [TaskKind, string][]).map(([kind, text]) => (
            <button key={kind} type="button" role="tab" aria-selected={draft.kind === kind}
              onClick={() => onChange({ kind })}
              className={`h-full flex-1 rounded-[6px] text-[12px] font-medium transition ${draft.kind === kind ? 'bg-shell text-brand shadow-sm' : 'text-ink-dim hover:text-ink'}`}>
              {text}
            </button>
          ))}
        </div>

        <div>
          <label className={label} htmlFor="task-pickup">{t.tasks.pickupAddress}</label>
          <div className="flex items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <input id="task-pickup" value={draft.pickupAddress} onChange={(e) => onChange({ pickupAddress: e.target.value })}
                placeholder={t.tasks.pickupAddressPlaceholder} data-testid="task-pickup"
                className={`${field} pe-8 ${pickupMissing ? 'border-[#E5484D] focus:border-[#E5484D]' : ''}`} />
              {draft.pickupAddress && (
                <button type="button" onClick={() => onChange({ pickupAddress: '', pickupLat: null, pickupLon: null })}
                  aria-label={t.common.clear} className="absolute end-2 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-ink-dim hover:text-ink">
                  <CloseIcon className="size-3" />
                </button>
              )}
            </div>
            <button type="button" onClick={onPickAddress} title={t.tasks.addressTitle} aria-label={t.tasks.addressTitle}
              data-testid="task-pick-map"
              className="grid size-[34px] shrink-0 place-items-center rounded-[8px] border border-line text-brand transition hover:bg-shell-2">
              <PinIcon className="size-4" />
            </button>
          </div>
        </div>

        <div>
          <label className={label} htmlFor="task-pickup-at">{t.tasks.pickupAt}</label>
          <div className="relative">
            <input id="task-pickup-at" type="datetime-local" value={draft.pickupAt} onChange={(e) => onChange({ pickupAt: e.target.value })}
              placeholder={t.tasks.pickupAtPlaceholder} className={`${field} pe-9`} />
            <CalendarIcon className="pointer-events-none absolute end-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-dim" />
          </div>
        </div>

        <label className="flex items-center gap-2 text-[12px] text-ink">
          <input type="checkbox" checked={draft.autoStatus} onChange={(e) => onChange({ autoStatus: e.target.checked })}
            className="size-[14px] rounded border-line accent-[#0aa5ca]" />
          {t.tasks.autoStatus}
        </label>

        <div>
          <label className={label} htmlFor="task-delivery">{t.tasks.deliveryAddress}</label>
          <input id="task-delivery" value={draft.deliveryAddress} onChange={(e) => onChange({ deliveryAddress: e.target.value })}
            placeholder={t.tasks.deliveryAddressPlaceholder} className={field} />
        </div>

        <div>
          <label className={label} htmlFor="task-delivery-at">{t.tasks.deliveryAt}</label>
          <div className="relative">
            <input id="task-delivery-at" type="datetime-local" value={draft.deliveryAt} onChange={(e) => onChange({ deliveryAt: e.target.value })}
              placeholder={t.tasks.deliveryAtPlaceholder} className={`${field} pe-9`} />
            <CalendarIcon className="pointer-events-none absolute end-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-dim" />
          </div>
        </div>

        <div>
          <label className={label} htmlFor="task-comment">{t.tasks.comment}</label>
          <textarea id="task-comment" value={draft.comment} onChange={(e) => onChange({ comment: e.target.value })}
            placeholder={t.tasks.commentPlaceholder} rows={2}
            className="w-full rounded-[10px] border border-line bg-shell px-3 py-2 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand" />
        </div>
      </div>

      {/* Save first, cancel after it, each at its own end of the row: the sides follow the reading
          direction, so «حفظ» is far right in Arabic and far left in English. */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line px-3 py-2.5">
        <button type="submit" disabled={saving} data-testid="task-save"
          className="h-[34px] min-w-[64px] rounded-[8px] bg-[#0aa5ca] px-4 text-[12px] font-medium text-white transition hover:bg-[#0a94b8] disabled:opacity-60">
          {t.tasks.save}
        </button>
        <button type="button" onClick={onCancel}
          className="h-[34px] min-w-[64px] rounded-[8px] border border-[#0aa5ca] px-4 text-[12px] font-medium text-[#0aa5ca] transition hover:bg-[#e8f7fb]">
          {t.tasks.cancel}
        </button>
      </div>
    </form>
  );
}
