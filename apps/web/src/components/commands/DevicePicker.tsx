'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { CommandDevice } from '@/lib/commands';
import { Check, T } from '@/components/reports/injaz-ui';
import { ChevronIcon } from '@/components/ui/icons';
import { boxStyle, panelStyle } from './form-bits';

interface Props {
  devices: CommandDevice[];
  picked: string[];
  onChange: (next: string[]) => void;
  /** The box's own test id; the panel and its rows take their names from it. */
  testId: string;
}

/**
 * «الأجهزة»: one box that opens the fleet, grouped by the vehicle group each car belongs to, the way the
 * reference lists it.
 *
 * Grouping is what makes a fleet of a hundred tractors usable: the operator thinks in branches, and a
 * flat alphabetical list makes them read every row to find one. Each group carries its own «اختر الكل»,
 * so a whole branch is one press, and the search above filters across all of them.
 */
export function DevicePicker({ devices, picked, onChange, testId }: Props) {
  const c = useT().commands;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  // The panel lives inside the dialog, and a dialog clips what leaves it: so it measures the room the
  // scrolling body has, opens downward when there is some and upward when there is not, and scrolls its
  // own list. On a phone that is the difference between a list that can be reached and one that cannot.
  const [at, setAt] = useState<{ down: boolean; maxHeight: number } | null>(null);

  const place = () => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    let frame: DOMRect | null = box.current?.closest('[role=dialog]')?.getBoundingClientRect() ?? null;
    for (let el = box.current?.parentElement; el; el = el.parentElement) {
      const overflow = getComputedStyle(el).overflowY;
      if (overflow === 'auto' || overflow === 'scroll') { frame = el.getBoundingClientRect(); break; }
    }
    const topLimit = (frame ? frame.top : 0) + 8;
    const bottomLimit = (frame ? frame.bottom : window.innerHeight) - 8;
    const below = bottomLimit - rect.bottom - 8;
    const above = rect.top - topLimit - 8;
    const down = below >= 160 || below >= above;
    setAt({ down, maxHeight: Math.max(120, Math.min(320, down ? below : above)) });
  };

  useEffect(() => {
    if (!open) { setAt(null); return; }
    place();
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onScroll = () => place();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const shown = needle ? devices.filter((d) => d.label.toLowerCase().includes(needle)) : devices;
    const byGroup = new Map<string, CommandDevice[]>();
    for (const device of shown) {
      const key = device.group?.trim() || c.noGroup;
      const list = byGroup.get(key);
      if (list) list.push(device);
      else byGroup.set(key, [device]);
    }
    // Named groups first, in the order the api gave them; the ones with no group last.
    return [...byGroup.entries()].sort(([a], [b]) => (a === c.noGroup ? 1 : b === c.noGroup ? -1 : 0));
  }, [devices, query, c.noGroup]);

  const shown = useMemo(() => groups.flatMap(([, list]) => list), [groups]);
  const allPicked = shown.length > 0 && shown.every((d) => picked.includes(d.id));
  const toggleGroup = (list: CommandDevice[]) => {
    const everyOne = list.every((d) => picked.includes(d.id));
    const ids = new Set(picked);
    for (const device of list) { if (everyOne) ids.delete(device.id); else ids.add(device.id); }
    onChange([...ids]);
  };

  const label = picked.length === 0
    ? c.chooseDevices
    : picked.length === 1
      ? devices.find((d) => d.id === picked[0])?.label ?? `${picked.length}`
      : `${picked.length} ${c.devices}`;

  return (
    <div ref={box} style={{ position: 'relative' }}>
      <button type="button" data-testid={testId} onClick={() => setOpen((o) => !o)} aria-expanded={open}
        style={{ ...boxStyle, display: 'flex', alignItems: 'center', gap: 6, textAlign: 'start' }}>
        <span style={{ flex: 1, minWidth: 0, color: picked.length ? T.ink : T.placeholder, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {label}
        </span>
        <ChevronIcon className="size-3" />
      </button>

      {open && at && (
        <div style={{ ...panelStyle, ...(at.down ? { top: 36 } : { top: 'auto', bottom: 38 }), maxHeight: at.maxHeight, display: 'flex', flexDirection: 'column' }}
          data-testid={`${testId}-panel`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: 8, borderBottom: `1px solid ${T.line}` }}>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={c.search} autoFocus
              style={{ ...boxStyle, height: 30, flex: 1 }} />
            <button type="button" onClick={() => onChange(allPicked ? [] : shown.map((d) => d.id))}
              style={{ fontSize: 11, color: T.accent, whiteSpace: 'nowrap' }}>
              {allPicked ? c.clearAll : c.selectAll}
            </button>
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            {shown.length === 0 && <p style={{ padding: 10, fontSize: 11.5, color: T.dim }}>{c.noDevices}</p>}
            {groups.map(([name, list]) => {
              const everyOne = list.every((d) => picked.includes(d.id));
              return (
                <div key={name}>
                  {/* The branch's own row: its name, how many cars it holds, and one press for all of them. */}
                  <div data-testid={`${testId}-group`}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, paddingInline: 10, background: T.field, borderBottom: `1px solid ${T.line}` }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 11, fontWeight: 600, color: T.ink, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {name} <span style={{ fontWeight: 400, color: T.dim }}>· {list.length}</span>
                    </span>
                    <button type="button" onClick={() => toggleGroup(list)}
                      style={{ fontSize: 10.5, color: T.accent, whiteSpace: 'nowrap' }}>
                      {everyOne ? c.clearAll : c.selectAll}
                    </button>
                  </div>
                  {list.map((device) => (
                    <div key={device.id} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 30, paddingInline: 10, borderBottom: `1px solid ${T.line}` }}>
                      <Check checked={picked.includes(device.id)} label={device.label}
                        onChange={(next) => onChange(next ? [...picked, device.id] : picked.filter((id) => id !== device.id))} />
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
