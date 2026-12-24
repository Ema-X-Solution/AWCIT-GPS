'use client';
import { useT } from '@/lib/i18n';
import type { Task } from '@/lib/tasks';
import type { MenuAction } from '@/components/ui/RowMenu';
import { ChevronIcon, ListIcon, PlusIcon, SearchIcon, TasksIcon } from '@/components/ui/icons';
import { TaskCard } from './TaskCard';

interface Props {
  tasks: Task[];
  query: string;
  onQuery: (q: string) => void;
  onAdd?: () => void;
  onTableView: () => void;
  menuFor: (task: Task) => MenuAction[];
  onOpen: (task: Task) => void;
  /** The form takes the panel over, the way the platform opens it in the same frame. */
  children?: React.ReactNode;
  replacing: boolean;
  folded: boolean;
  onFold: (folded: boolean) => void;
  onBack: () => void;
}

/**
 * The floating frame the platform puts over the map, to its measurements: a 330px card, a header
 * carrying the back arrow, the task icon and «مهام», a toolbar with the search box at the start edge
 * and then the list button and the + at the end edge, and the tasks under them.
 */
export function TasksPanel({ tasks, query, onQuery, onAdd, onTableView, menuFor, onOpen, children, replacing, folded, onFold, onBack }: Props) {
  const t = useT();

  if (folded) {
    return (
      <button type="button" onClick={() => onFold(false)} title={t.tasks.title} aria-label={t.tasks.title}
        className="pointer-events-auto grid size-[35px] shrink-0 place-items-center rounded-[10px] bg-shell text-[#6B7485] shadow-[0_6px_24px_rgba(10,21,48,0.18)] ring-1 ring-black/5 transition hover:bg-shell-2">
        <ChevronIcon className="size-[18px] rtl:rotate-180" />
      </button>
    );
  }

  return (
    <div className={`pointer-events-auto flex max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-[12px] bg-shell shadow-[0_6px_24px_rgba(10,21,48,0.18)] ring-1 ring-black/5 ${replacing ? 'w-[385px]' : 'w-[330px]'}`}>
      <div className="flex h-14 shrink-0 items-center gap-1.5 border-b border-line px-3">
        <button type="button" onClick={replacing ? onBack : () => onFold(true)} title={t.tasks.title} aria-label={t.tasks.title}
          className="grid size-8 shrink-0 place-items-center rounded-[8px] text-[#6B7485] transition hover:bg-shell-2">
          <ChevronIcon className="size-[18px] rotate-180 rtl:rotate-0" />
        </button>
        <TasksIcon className="size-4 shrink-0 text-brand" />
        <h1 className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">{t.tasks.title}</h1>
      </div>

      {replacing ? children : (
        <>
          <div className="flex h-[58px] shrink-0 items-center gap-2 px-[8px] py-[12px]">
            {/* The search sits at the start edge of the row and the commands follow at the end edge:
                the table view, then the blue plus, last - the order the user set for every panel. The
                field is the search, so it carries no magnifier of its own. */}
            <div className="relative h-[34px] min-w-0 flex-1 overflow-hidden rounded-[20px] bg-[#F3F5F7]">
              <input value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t.tasks.search} aria-label={t.tasks.search}
                className="h-full w-full border-0 bg-[#F3F5F7] px-3 text-[12px] font-medium text-ink outline-none placeholder:text-[#C5CAD3]" />
            </div>
            <button type="button" onClick={onTableView} aria-label={t.tasks.tableView} title={t.tasks.tableView} data-testid="task-table-view"
              className="grid h-[34px] w-[53px] shrink-0 place-items-center rounded-[8px] bg-[#F3F5F7] text-[#0aa5ca] transition hover:bg-shell-2">
              <ListIcon className="size-[15px]" />
            </button>
            {onAdd && (
              <button type="button" onClick={onAdd} aria-label={t.tasks.addTitle} title={t.tasks.addTitle} data-testid="task-add"
                className="flex h-[34px] shrink-0 items-center gap-1.5 rounded-[8px] bg-brand px-3 text-[12px] font-semibold text-white transition hover:bg-brand-strong">
                <PlusIcon className="size-[14px]" />
                <span>{t.tasks.addTitle}</span>
              </button>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {tasks.length === 0 ? (
              <div className="flex h-[150px] flex-col items-center justify-center gap-2 p-4 text-center">
                <SearchIcon className="size-8 text-[#AAB3C0]" />
                <p className="text-[14px] text-[#AAB3C0]">{t.tasks.empty}</p>
              </div>
            ) : (
              <ul className="space-y-2 py-1">
                {tasks.map((task) => (
                  <TaskCard key={task.id} task={task} menu={menuFor(task)} onOpen={() => onOpen(task)} />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
