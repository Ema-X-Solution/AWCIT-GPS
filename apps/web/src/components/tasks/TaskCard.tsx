'use client';
import { useT } from '@/lib/i18n';
import type { Task } from '@/lib/tasks';
import { STATUS_COLOR, formatTaskTime, statusLabel } from '@/lib/tasks';
import { PinIcon } from '@/components/ui/icons';
import { RowMenu, type MenuAction } from '@/components/ui/RowMenu';

/**
 * One task in the floating panel, drawn the way the platform draws it: the title and the status chip
 * on the first line, the device under them, then the address with a pin, and the ⋮ menu at the
 * start edge.
 */
export function TaskCard({ task, menu, onOpen }: { task: Task; menu: MenuAction[]; onOpen: () => void }) {
  const t = useT();
  const when = formatTaskTime(task.pickupAt, t.dateLocale);
  return (
    <li className="relative rounded-[10px] border border-line bg-shell px-2 py-2.5 transition hover:border-[#c9d2dc]">
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" onClick={onOpen} className="min-w-0 flex-1 truncate text-start text-[13px] font-medium text-ink hover:text-brand">
              {task.title?.trim() || task.pickupAddress}
            </button>
            <span className="shrink-0 rounded-[6px] px-2 py-[3px] text-[11px] font-medium text-white"
              style={{ backgroundColor: STATUS_COLOR[task.status] }} data-task-status={task.status}>
              {statusLabel(t.tasks, task.status)}
            </span>
          </div>
          {task.vehicleName && <p className="mt-1 truncate text-[12px] text-ink-dim">{task.vehicleName}</p>}
          <p className="mt-1 flex items-start gap-1 text-[12px] text-ink-dim">
            <PinIcon className="mt-[1px] size-3 shrink-0 text-brand" />
            <span className="min-w-0 flex-1 truncate">{task.pickupAddress}{when ? ` · ${when}` : ''}</span>
          </p>
        </div>
        <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
          <RowMenu label={t.tasks.menu} soonLabel={t.nav.soon} items={menu}
            triggerClassName="grid size-7 place-items-center rounded-[6px] text-ink-dim hover:bg-shell-2 hover:text-ink"
            iconClassName="size-[15px]" />
        </div>
      </div>
    </li>
  );
}
