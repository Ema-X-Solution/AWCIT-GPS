'use client';
import { useT } from '@/lib/i18n';
import type { Vehicle } from '@/lib/types';
import type { MenuAction } from '@/components/ui/RowMenu';
import { ChevronIcon, FolderIcon } from '@/components/ui/icons';
import type { VehicleSection } from './groupSections';
import { VehicleRow } from './VehicleRow';

interface Props {
  section: VehicleSection;
  open: boolean;
  onToggle: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  menuFor: (v: Vehicle) => MenuAction[];
}

/** One group: its name and count, the fold arrow, and its vehicles underneath. */
export function VehicleGroupSection({ section, open, onToggle, selectedId, onSelect, menuFor }: Props) {
  const t = useT();
  return (
    <li>
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="flex w-full items-center gap-2 border-b border-line bg-shell-2 px-2.5 py-2 text-start transition hover:bg-shell-3">
        <FolderIcon className="size-3.5 shrink-0 text-brand" />
        <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-ink">{section.name ?? t.filter.noGroup}</span>
        <span className="shrink-0 rounded-full bg-shell px-2 py-0.5 text-[10.5px] font-semibold text-ink-dim ring-1 ring-line">{section.count}</span>
        <ChevronIcon className={`size-3.5 shrink-0 text-ink-dim transition-transform ${open ? 'rotate-90' : 'rtl:rotate-180'}`} />
      </button>
      {open && (
        <ul>
          {section.rows.map((v) => (
            <VehicleRow key={v.id} vehicle={v} selected={selectedId === v.id} onSelect={() => onSelect(v.id)} menu={menuFor(v)} />
          ))}
        </ul>
      )}
    </li>
  );
}
