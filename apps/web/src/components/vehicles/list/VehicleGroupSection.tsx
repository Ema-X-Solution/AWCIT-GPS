'use client';
import { useT } from '@/lib/i18n';
import type { Vehicle } from '@/lib/types';
import type { MenuAction } from '@/components/ui/RowMenu';
import { ChevronIcon } from '@/components/ui/icons';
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
    <li className="rounded-[10px] border border-[#DDE3E8]">
      {/* The platform's group header: the fold arrow, the plain name and a quiet count, no chip. */}
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="flex h-[42px] w-full items-center gap-2 px-2 text-start transition hover:bg-[#F3F5F7]">
        <ChevronIcon className={`size-[10px] shrink-0 text-[#6B7485] transition-transform ${open ? 'rotate-90' : 'rtl:rotate-0'}`} />
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium" style={{ color: '#30313D' }}>{section.name ?? t.filter.noGroup}</span>
        <span className="shrink-0 rounded-[4px] bg-[#EFF2F7] text-[10px] font-normal leading-none" style={{ padding: '3.5px 6.5px 4px', minWidth: 31, color: '#30313D' }}>{section.count}</span>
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
