'use client';
import { useT } from '@/lib/i18n';
import type { TaskGroup, TaskDraft, TaskKind, TaskPriority, TaskStatus } from '@/lib/tasks';
import { TASK_PRIORITIES, TASK_STATUSES, priorityLabel, statusLabel } from '@/lib/tasks';
import { CalendarIcon, CloseIcon, PinIcon } from '@/components/ui/icons';
import { FormActions, readError, useFormContext } from '@/components/ui/form';

const field = 'h-[32px] w-full rounded-[10px] border border-line bg-shell px-3 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand';
const label = 'mb-[3px] block text-[11.5px] font-medium text-ink';

interface Props {
  mode: 'create' | 'edit';
  vehicles: { id: string; name: string }[];
  groups: TaskGroup[];
  onPickAddress: () => void;
  onCancel: () => void;
  onSave: () => void;
}

/**
 * «مهمة»: the platform's task form, field for field and in its order.
 *
 * جهاز → العنوان → (الحالة, on the edit form only) → رقم الفاتورة and أفضلية side by side → مجموعة
 * المهام → the Location / Pick up–Delivery control → عنوان الاستلام (the one required field, with the
 * map picker behind its button) → وقت الاستلام with «تغيير الحالة التلقائية» → عنوان التسليم → موعد
 * التسليم → تعليق. The two buttons at the bottom are the shared save/cancel row.
 *
 * The values live in the page's form store: this component reads them with `watch` and writes them
 * with `setValue`, and the address picker writes the same store when it applies a point.
 */
export function TaskForm({ mode, vehicles, groups, onPickAddress, onCancel, onSave }: Props) {
  const t = useT();
  const { register, setValue, watch, formState } = useFormContext<TaskDraft>();
  const draft = watch();
  const pickupError = readError(formState.errors, 'pickupAddress');

  return (
    <form className="flex min-h-0 flex-1 flex-col overflow-hidden" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2.5">
        <div>
          <label className={label} htmlFor="task-device">{t.tasks.device}</label>
          <select id="task-device" {...register('vehicleId')} className={field}>
            <option value="">{t.tasks.devicePlaceholder}</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </div>

        <div>
          <label className={label} htmlFor="task-title">{t.tasks.titleField}</label>
          <input id="task-title" {...register('title')} placeholder={t.tasks.titlePlaceholder} className={field} />
        </div>

        {mode === 'edit' && (
          <div>
            <label className={label} htmlFor="task-status">{t.tasks.status}</label>
            <select id="task-status" value={draft.status}
              onChange={(e) => setValue('status', e.target.value as TaskStatus, { shouldDirty: true })} className={field}>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{statusLabel(t.tasks, s)}</option>)}
            </select>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={label} htmlFor="task-invoice">{t.tasks.invoiceNo}</label>
            <input id="task-invoice" {...register('invoiceNo')} placeholder={t.tasks.invoiceNoPlaceholder} className={field} />
          </div>
          <div>
            <label className={label} htmlFor="task-priority">{t.tasks.priority}</label>
            <select id="task-priority" value={draft.priority}
              onChange={(e) => setValue('priority', e.target.value as TaskPriority, { shouldDirty: true })} className={field}>
              {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{priorityLabel(t.tasks, p)}</option>)}
            </select>
          </div>
        </div>

        <div>
          <label className={label} htmlFor="task-group">{t.tasks.group}</label>
          <select id="task-group" {...register('groupId')} className={field}>
            <option value="">{t.tasks.groupPlaceholder}</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </div>

        {/* The platform's segmented control: two halves, the chosen one white. */}
        <div className="flex h-[34px] items-center rounded-[8px] bg-[#F3F5F7] p-[3px]" role="tablist">
          {([['location', t.tasks.tabLocation], ['pickup_delivery', t.tasks.tabPickupDelivery]] as [TaskKind, string][]).map(([kind, text]) => (
            <button key={kind} type="button" role="tab" aria-selected={draft.kind === kind}
              onClick={() => setValue('kind', kind, { shouldDirty: true })}
              className={`h-full flex-1 rounded-[6px] text-[12px] font-medium transition ${draft.kind === kind ? 'bg-shell text-brand shadow-sm' : 'text-ink-dim hover:text-ink'}`}>
              {text}
            </button>
          ))}
        </div>

        <div>
          <label className={label} htmlFor="task-pickup">{t.tasks.pickupAddress}</label>
          <div className="flex items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <input id="task-pickup" value={draft.pickupAddress}
                onChange={(e) => setValue('pickupAddress', e.target.value, { shouldDirty: true })}
                placeholder={t.tasks.pickupAddressPlaceholder} data-testid="task-pickup"
                className={`${field} pe-8 ${pickupError ? 'border-[#E5484D] focus:border-[#E5484D]' : ''}`} />
              {draft.pickupAddress && (
                <button type="button"
                  onClick={() => {
                    setValue('pickupAddress', '', { shouldDirty: true });
                    setValue('pickupLat', null, { shouldDirty: true });
                    setValue('pickupLon', null, { shouldDirty: true });
                  }}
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
          {pickupError && <p className="mt-1 text-[11px] font-medium text-danger">{pickupError}</p>}
        </div>

        <div>
          <label className={label} htmlFor="task-pickup-at">{t.tasks.pickupAt}</label>
          <div className="relative">
            <input id="task-pickup-at" type="datetime-local" {...register('pickupAt')}
              placeholder={t.tasks.pickupAtPlaceholder} className={`${field} pe-9`} />
            <CalendarIcon className="pointer-events-none absolute end-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-dim" />
          </div>
        </div>

        <label className="flex items-center gap-2 text-[12px] text-ink">
          <input type="checkbox" checked={draft.autoStatus}
            onChange={(e) => setValue('autoStatus', e.target.checked, { shouldDirty: true })}
            className="size-[14px] rounded border-line accent-[#0aa5ca]" />
          {t.tasks.autoStatus}
        </label>

        <div>
          <label className={label} htmlFor="task-delivery">{t.tasks.deliveryAddress}</label>
          <input id="task-delivery" {...register('deliveryAddress')} placeholder={t.tasks.deliveryAddressPlaceholder} className={field} />
        </div>

        <div>
          <label className={label} htmlFor="task-delivery-at">{t.tasks.deliveryAt}</label>
          <div className="relative">
            <input id="task-delivery-at" type="datetime-local" {...register('deliveryAt')}
              placeholder={t.tasks.deliveryAtPlaceholder} className={`${field} pe-9`} />
            <CalendarIcon className="pointer-events-none absolute end-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-dim" />
          </div>
        </div>

        <div>
          <label className={label} htmlFor="task-comment">{t.tasks.comment}</label>
          <textarea id="task-comment" {...register('comment')} placeholder={t.tasks.commentPlaceholder} rows={2}
            className="w-full rounded-[10px] border border-line bg-shell px-3 py-2 text-[12px] text-ink outline-none placeholder:text-ink-dim focus:border-brand" />
        </div>
      </div>

      {/* The shared row: «حفظ» at the start edge, «إلغاء» at the far end, following the direction. */}
      <div className="flex shrink-0 items-center border-t border-line px-3 py-2.5">
        <FormActions submitLabel={t.tasks.save} cancelLabel={t.tasks.cancel} onCancel={onCancel}
          submitting={formState.isSubmitting} submitTestId="task-save" />
      </div>
    </form>
  );
}
