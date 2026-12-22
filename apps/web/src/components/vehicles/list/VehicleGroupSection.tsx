'use client';
import { useT } from '@/lib/i18n';
import type { Vehicle } from '@/lib/types';
import type { MenuAction } from '@/components/ui/RowMenu';
import { RowMenu } from '@/components/ui/RowMenu';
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
  /** The group's switch: on draws every one of its vehicles, off takes them all off the map. */
  onToggleMap: (visible: boolean) => void;
  /** The one item on the group's kebab: start a new group. */
  onAddGroup?: () => void;
  /** Vehicles switched off one by one; a group that is off shows all of its rows unchecked. */
  hiddenVehicles: string[];
  onToggleVehicle: (id: string) => void;
}

/**
 * One group header, to the platform's numbers: the fold arrow, the group's switch, its plain name
 * and a quiet count, then the kebab at the far end. The kebab carries a single item, «اضف جديد»,
 * which opens the create-group dialog.
 */
export function VehicleGroupSection({ section, open, onToggle, selectedId, onSelect, menuFor, onToggleMap, onAddGroup, hiddenVehicles, onToggleVehicle }: Props) {
  const t = useT();
  // The group box mirrors its rows, as the platform's does: ticked only while every row is on, and a
  // single row switched off leaves it empty. It is a master switch, not a third state of its own.
  const allOn = section.rows.length > 0 && section.rows.every((v) => !hiddenVehicles.includes(v.id));
  const items: MenuAction[] = onAddGroup
    ? [{ key: 'add-group', label: t.list.addNew, onSelect: onAddGroup }]
    : [];

  return (
    // Flat like the platform: the group is a plain 42px header, not a bordered card.
    // Each group is its own card, as the platform draws it: a hairline border with a 10px radius,
    // the header inside it and the rows below, with the header's divider only while it is open.
    <li className="mb-2 overflow-hidden rounded-[10px] border border-row-divider last:mb-0">
      <div className={`flex h-[43px] items-center gap-2 px-2 transition-colors hover:bg-row-hover ${open ? 'border-b border-row-divider' : ''}`}>
        <input type="checkbox" checked={allOn} onChange={() => onToggleMap(!allOn)}
          aria-label={`${t.filter.onMap} ${section.name ?? t.filter.noGroup}`}
          className="size-4 shrink-0 cursor-pointer rounded-[3.5px] accent-[#0AA5CA]" />
        <button type="button" onClick={onToggle} aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-start">
          <span className="min-w-0 truncate text-[12px] font-medium text-group-head">{section.name ?? t.filter.noGroup}</span>
          <span className="grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-badge px-1 text-[10px] font-normal leading-none text-badge-ink">{section.count}</span>
        </button>
        {items.length > 0 && <RowMenu label={t.menu.label} soonLabel={t.nav.soon} items={items} className="shrink-0" />}
        {/* The fold sits past the kebab, so the row reads: the group's box, its name, the menu, and
            last the arrow that opens the group - the same order the platform gives the header. */}
        <button type="button" onClick={onToggle} aria-expanded={open} aria-label={section.name ?? t.filter.noGroup}
          className="grid size-4 shrink-0 place-items-center">
          <ChevronIcon className={`size-[10px] text-muted transition-transform ${open ? 'rotate-90' : 'rtl:rotate-0'}`} />
        </button>
      </div>
      {open && (
        <ul className="group-items py-1">
          {section.rows.map((v) => (
            <VehicleRow key={v.id} vehicle={v} selected={selectedId === v.id} onSelect={() => onSelect(v.id)}
              visible={!hiddenVehicles.includes(v.id)} onToggleVisible={() => onToggleVehicle(v.id)} menu={menuFor(v)} />
          ))}
        </ul>
      )}
    </li>
  );
}
