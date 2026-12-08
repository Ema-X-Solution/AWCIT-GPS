'use client';
import { useT } from '@/lib/i18n';
import { FolderIcon } from '@/components/ui/icons';

interface Props {
  /** Whether the list is grouped; the chip is the switch for it. */
  on: boolean;
  onToggle: () => void;
}

/**
 * The platform's folder chip: 36x24 on a transparent box with no border, an 18px folder in
 * #0AA5CA while the list is grouped and in grey when it is flat. It is a toggle, not a menu.
 */
export function GroupChip({ on, onToggle }: Props) {
  const t = useT();
  return (
    <button type="button" onClick={onToggle} aria-pressed={on} aria-label={t.filter.group} title={t.filter.group}
      className="grid h-[24px] w-[36px] place-items-center bg-transparent">
      <span className="transition-colors" style={{ color: on ? '#0AA5CA' : 'rgb(107,116,133)' }}>
        <FolderIcon className="size-[18px]" />
      </span>
    </button>
  );
}
