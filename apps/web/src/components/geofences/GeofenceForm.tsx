'use client';
import { useT } from '@/lib/i18n';
import { GEOFENCE_COLORS, type GeofenceDraft } from '@/lib/geofence';
import { CloseIcon } from '@/components/ui/icons';

interface Props {
  mode: 'create' | 'edit';
  draft: GeofenceDraft;
  onChange: (patch: Partial<GeofenceDraft>) => void;
  onCancel: () => void;
  onSave: () => void;
  canSave: boolean;
  saving: boolean;
  error: string;
  onFinishShape: () => void;
  onUndoPoint: () => void;
}

const field = 'h-[34px] w-full rounded-[8px] border border-[#DDE3E8] bg-shell px-2 text-[12px] text-ink outline-none focus:border-brand';
const label = 'mb-1 block text-[11px] text-ink-dim';

/**
 * The zone form, field for field in the platform's order: the name, the shape, the group, the
 * maximum speed and the background colour, then cancel and save.
 */
export function GeofenceForm({ mode, draft, onChange, onCancel, onSave, canSave, saving, error, onFinishShape, onUndoPoint }: Props) {
  const t = useT();
  const g = t.geofences;
  const drawing = draft.shape === 'polygon' ? draft.polygon.length : draft.center ? 2 : 0;

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); if (canSave) onSave(); }}>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        <div>
          <label className={label} htmlFor="fence-name">{g.name}</label>
          <input id="fence-name" className={field} placeholder={g.namePlaceholder} value={draft.name}
            onChange={(e) => onChange({ name: e.target.value })} />
        </div>

        <div>
          <label className={label} htmlFor="fence-type">{g.type}</label>
          <select id="fence-type" className={field} value={draft.shape}
            onChange={(e) => onChange({ shape: e.target.value as GeofenceDraft['shape'], polygon: [], center: null, radiusM: null })}>
            <option value="polygon">{g.types.polygon}</option>
            <option value="circle">{g.types.circle}</option>
          </select>
        </div>

        <div>
          <label className={label} htmlFor="fence-group">{g.group}</label>
          <div className="flex items-center gap-2">
            <button type="button" id="fence-group" disabled
              className="flex h-[34px] min-w-0 flex-1 items-center justify-between rounded-[8px] border border-[#DDE3E8] bg-shell px-2 text-[12px] text-ink-dim">
              <span className="truncate">{g.chooseGroup}</span>
              <span className="rounded-full bg-shell-3 px-1.5 text-[9px]">{t.nav.soon}</span>
            </button>
            <button type="button" disabled aria-label={g.add}
              className="grid h-[34px] w-[42px] shrink-0 place-items-center rounded-[8px] bg-brand text-white opacity-60">+</button>
          </div>
        </div>

        <div>
          <label className={label} htmlFor="fence-speed">{g.maxSpeed}</label>
          <input id="fence-speed" className={field} inputMode="numeric" placeholder={g.maxSpeedPlaceholder}
            value={draft.speedLimitKmh ?? ''} onChange={(e) => {
              const n = Number(e.target.value.replace(/[^\d]/g, ''));
              onChange({ speedLimitKmh: e.target.value.trim() === '' ? null : Math.min(300, Math.max(1, n)) });
            }} />
        </div>

        <div>
          <label className={label} htmlFor="fence-color">{g.color}</label>
          <div className="flex items-center gap-2">
            <span aria-hidden className="size-5 shrink-0 rounded-full ring-1 ring-black/10" style={{ backgroundColor: draft.color }} />
            <input id="fence-color" className={`${field} flex-1`} placeholder={g.colorPlaceholder} value={draft.color}
              onChange={(e) => onChange({ color: e.target.value })} />
            <input type="color" aria-label={g.color} value={draft.color}
              onChange={(e) => onChange({ color: e.target.value })}
              className="size-[22px] shrink-0 cursor-pointer rounded-full border-0 bg-transparent p-0" />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {GEOFENCE_COLORS.map((c) => (
              <button key={c} type="button" aria-label={c} onClick={() => onChange({ color: c })}
                className={`size-4 rounded-full ring-1 ring-black/10 ${draft.color === c ? 'outline outline-2 outline-offset-1 outline-brand' : ''}`}
                style={{ backgroundColor: c }} />
            ))}
          </div>
        </div>

        <div className="rounded-[8px] bg-shell-2 px-2 py-2">
          <p className="text-[10px] leading-4 text-ink-dim">{g.drawHint}</p>
          <p className="mt-1 text-[10px] leading-4 text-ink-dim">
            {draft.shape === 'polygon' ? g.drawing.polygon : g.drawing.circle}
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <span className="text-[10px] text-ink-dim">{drawing}</span>
            {draft.shape === 'polygon' && draft.polygon.length > 0 && (
              <>
                <button type="button" onClick={onUndoPoint}
                  className="h-[24px] rounded-[6px] border border-line px-2 text-[10px] text-ink">{g.drawing.undo}</button>
                <button type="button" onClick={onFinishShape} disabled={draft.polygon.length < 3}
                  className="h-[24px] rounded-[6px] border border-brand px-2 text-[10px] text-brand-ink disabled:opacity-40">{g.drawing.finish}</button>
              </>
            )}
            {(draft.shape === 'circle' && draft.center) && (
              <button type="button" onClick={() => onChange({ center: null, radiusM: null })}
                className="grid size-[24px] place-items-center rounded-[6px] border border-line text-ink-dim" aria-label={g.cancel}>
                <CloseIcon className="size-3" />
              </button>
            )}
          </div>
        </div>

        {error !== '' && <p className="text-[11px] text-danger">{error}</p>}
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-line px-3 py-2.5">
        <button type="button" onClick={onCancel}
          className="h-[34px] flex-1 rounded-[8px] border border-brand text-[12px] font-bold text-brand-ink transition hover:bg-brand-soft">{g.cancel}</button>
        <button type="submit" disabled={!canSave || saving}
          className="h-[34px] flex-1 rounded-[8px] bg-brand text-[12px] font-bold text-white transition hover:bg-brand-strong disabled:opacity-40">
          {mode === 'edit' ? g.save : g.save}
        </button>
      </div>
    </form>
  );
}
