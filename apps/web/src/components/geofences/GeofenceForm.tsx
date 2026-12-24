'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import type { GeofenceDraft } from '@/lib/geofence';
import type { GeofenceGroup } from '@/lib/types';
import { CheckIcon, ChevronIcon, CloseIcon, PlusIcon, SearchIcon } from '@/components/ui/icons';
import { Field, FormActions, readError, useFormContext } from '@/components/ui/form';

interface Props {
  groups: GeofenceGroup[];
  /** The "+" beside the group field: the platform opens its group dialog from here. */
  onAddGroup: () => void;
  onCancel: () => void;
  onSave: () => void;
  /** The shape is the one field the map fills in, so the page resets its "finished" flag when it changes. */
  onShapeChange: () => void;
}

const field = 'h-[32px] w-full rounded-[10px] border border-[#DDE3E8] bg-shell px-3 text-[12px] font-medium text-ink outline-none placeholder:font-normal placeholder:text-[#C5CAD3] focus:border-brand';
const label = 'mb-[2px] block text-[12px] font-medium text-ink';
const row = 'mt-6';
const panel = 'absolute inset-x-0 top-[36px] z-30 rounded-[10px] bg-shell py-1 shadow-[0_8px_24px_rgba(10,21,48,0.16)] ring-1 ring-line';
const searchBox = 'relative mx-1 mb-1 h-[32px] overflow-hidden rounded-[8px] bg-[#F3F5F7]';
const searchInput = 'h-full w-full border-0 bg-[#F3F5F7] ps-8 pe-2 text-[12px] text-ink outline-none placeholder:text-[#C5CAD3]';

/** The platform's shape picker: a field that opens a searchable list with a tick on the chosen one. */
function ShapeSelect({ value, onChange }: { value: GeofenceDraft['shape']; onChange: (v: GeofenceDraft['shape']) => void }) {
  const t = useT();
  const g = t.geofences;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const options = [
    { key: 'polygon' as const, label: g.types.polygon },
    { key: 'circle' as const, label: g.types.circle },
  ];
  const shown = options.filter((o) => o.label.includes(query.trim()));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={open}
        className="flex h-[34px] w-full items-center gap-2 rounded-[10px] border border-[#DDE3E8] bg-shell pe-3 ps-3 text-start">
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink">{options.find((o) => o.key === value)?.label}</span>
        <ChevronIcon className="size-3 shrink-0 rotate-90 text-[#6B7485]" />
      </button>
      {open && (
        <div className={panel}>
          <div className={searchBox}>
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={g.search}
              aria-label={g.search} className={searchInput} />
            <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
          </div>
          <ul role="listbox">
            {shown.map((o) => (
              <li key={o.key}>
                <button type="button" role="option" aria-selected={o.key === value}
                  onClick={() => { onChange(o.key); setOpen(false); setQuery(''); }}
                  className="flex h-[35px] w-full items-center gap-2 px-3 text-start text-[12px] text-ink transition hover:bg-shell-2">
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.key === value && <CheckIcon className="size-3 shrink-0 text-brand" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * The platform's group picker: the same field shape as the type picker, over the zone groups,
 * with the chosen group shown in the field and an X to take the zone out of it again.
 */
function GroupSelect({ value, groups, onChange }: { value: string | null; groups: GeofenceGroup[]; onChange: (id: string | null) => void }) {
  const t = useT();
  const g = t.geofences;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const chosen = groups.find((x) => x.id === value) ?? null;
  const shown = groups.filter((x) => x.name.includes(query.trim()));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={box} className="relative min-w-0 flex-1">
      <div className="flex h-[34px] w-full items-center rounded-[10px] border border-[#DDE3E8] bg-shell ps-3 pe-1">
        <button type="button" id="fence-group" onClick={() => setOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={open}
          className="flex h-full min-w-0 flex-1 items-center gap-2 text-start">
          <span className={`min-w-0 flex-1 truncate text-[12px] font-medium ${chosen ? 'text-ink' : 'text-[#C5CAD3]'}`}>
            {chosen?.name ?? g.chooseGroup}
          </span>
          <ChevronIcon className="size-3 shrink-0 rotate-90 text-[#6B7485]" />
        </button>
        {chosen && (
          <button type="button" onClick={() => onChange(null)} aria-label={g.clearGroup} title={g.clearGroup}
            className="grid size-6 shrink-0 place-items-center rounded-[6px] text-[#6B7485] transition hover:bg-shell-2 hover:text-ink">
            <CloseIcon className="size-3" />
          </button>
        )}
      </div>
      {open && (
        <div className={panel}>
          <div className={searchBox}>
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={g.groupSearch}
              aria-label={g.groupSearch} className={searchInput} />
            <SearchIcon className="pointer-events-none absolute start-2.5 top-1/2 size-3 -translate-y-1/2 text-[#6B7485]" />
          </div>
          <ul role="listbox" className="max-h-[180px] overflow-y-auto">
            {shown.map((x) => (
              <li key={x.id}>
                <button type="button" role="option" aria-selected={x.id === value}
                  onClick={() => { onChange(x.id); setOpen(false); setQuery(''); }}
                  className="flex h-[35px] w-full items-center gap-2 px-3 text-start text-[12px] text-ink transition hover:bg-shell-2">
                  <span className="min-w-0 flex-1 truncate">{x.name}</span>
                  {x.id === value && <CheckIcon className="size-3 shrink-0 text-brand" />}
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="px-3 py-3 text-center text-[12px] text-[#AAB3C0]">{g.empty}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * The zone form, field for field in the platform's order and measurements: the name, the shape,
 * the group, the maximum speed and the background colour, then the shared save/cancel row.
 *
 * The values live in the page's form store, not here: the map writes the shape into the same store,
 * so a click on the map and a keystroke in this form are the same draft. This component reads the
 * fields it draws and writes them back with `setValue`; the search boxes and the open/closed state
 * of the two pickers are view state and stay local.
 */
export function GeofenceForm({ groups, onAddGroup, onCancel, onSave, onShapeChange }: Props) {
  const t = useT();
  const g = t.geofences;
  const { register, setValue, watch, formState } = useFormContext<GeofenceDraft>();
  const draft = watch();
  const shapeError = readError(formState.errors, 'shape');

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-5">
        <Field name="name" label={g.name}>
          <input {...register('name')} className={field} placeholder={g.namePlaceholder} aria-label={g.name} />
        </Field>

        <div className={row}>
          <span className={label}>{g.type}</span>
          <ShapeSelect value={draft.shape} onChange={(shape) => {
            // A shape change starts the drawing over: the other shape's corners or radius mean nothing.
            setValue('shape', shape, { shouldDirty: true });
            setValue('polygon', [], { shouldDirty: true });
            setValue('center', null, { shouldDirty: true });
            setValue('radiusM', null, { shouldDirty: true });
            onShapeChange();
          }} />
        </div>

        <div className={row}>
          <span className={label}>{g.group}</span>
          <div className="flex items-center gap-2">
            <GroupSelect value={draft.groupId} groups={groups}
              onChange={(groupId) => setValue('groupId', groupId, { shouldDirty: true })} />
            <button type="button" onClick={onAddGroup} aria-label={g.addGroup} title={g.addGroup}
              className="grid h-[34px] w-[52px] shrink-0 place-items-center rounded-[8px] bg-brand text-white transition hover:bg-brand-strong">
              <PlusIcon className="size-[14px]" />
            </button>
          </div>
        </div>

        <div className={row}>
          <label className={label} htmlFor="fence-speed">{g.maxSpeed}</label>
          <input id="fence-speed" className={field} inputMode="numeric" placeholder={g.maxSpeedPlaceholder}
            value={draft.speedLimitKmh ?? ''} onChange={(e) => {
              const n = Number(e.target.value.replace(/[^\d]/g, ''));
              setValue('speedLimitKmh', e.target.value.trim() === '' ? null : Math.min(300, Math.max(1, n)), { shouldDirty: true });
            }} />
        </div>

        <div className={row}>
          <label className={label} htmlFor="fence-color">{g.color}</label>
          <div className="flex h-[34px] w-full items-center rounded-[10px] border border-[#DDE3E8] bg-shell">
            <span className="grid h-8 w-11 shrink-0 place-items-center">
              <input type="color" aria-label={g.color} value={draft.color}
                onChange={(e) => setValue('color', e.target.value, { shouldDirty: true })}
                className="size-5 cursor-pointer appearance-none rounded-full border border-[#DDE3E8] bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0" />
            </span>
            <input id="fence-color" value={draft.color} placeholder={g.colorPlaceholder}
              onChange={(e) => setValue('color', e.target.value, { shouldDirty: true })}
              className="h-full min-w-0 flex-1 border-0 bg-transparent px-1 text-[12px] font-medium text-ink outline-none placeholder:font-normal placeholder:text-[#C5CAD3]" />
            <button type="button" onClick={() => setValue('color', '', { shouldDirty: true })} aria-label={g.clearColor}
              className="grid h-8 w-9 shrink-0 place-items-center text-[#6B7485] transition hover:text-ink">
              <CloseIcon className="size-3" />
            </button>
          </div>
        </div>

        {/* The name's error draws under its own field; the drawn shape has no field of its own. */}
        {shapeError && <p className="mt-3 text-[11px] text-danger">{shapeError}</p>}

        <div className="mt-5">
          <FormActions submitLabel={g.save} cancelLabel={g.cancel} onCancel={onCancel} submitting={formState.isSubmitting} />
        </div>
      </div>
    </form>
  );
}
