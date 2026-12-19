/**
 * @file LooksSection.tsx
 * @description The Looks tool: the looks grouped as Colour negative, Slide, Black and white and Creative (each tile's one-line description shows on pointing), and the person's own presets (kept on the server, read when the tool first shows), each as a small render of this very photo; bold looks carry a Vivid label. Pointing at one (or focusing it) shows it on the photo without choosing it; a click chooses it, which writes its values into the other tools' sliders. The chosen look's name heads the tool ("· edited" once a slider it set has moved) with Amount, which scales its values from neutral (0–100 %, like Lightroom's preset Amount); a retired look a recipe still names (no longer offered) heads it the same way, marked "· earlier look". An old recipe's legacy look shows its name with Amount (blended in OkLab) and the Film grain switch, as before. A preset applies everything but the framing, spots and masks. "Save as preset" keeps the current edit under a name. The credit for the looks' source closes the tool.
 * Used by: the tool panel (desktop) and the phone sheet's Looks tab.
 */
import { useEffect, useMemo, useState } from 'react';
import { toastError } from '@frameer/components';
import { Check, Plus, X } from '@/items/icons/lucide';
import { MAX_PRESETS, usePhotoEditStore } from '@/stores/photoEditStore';
import { legacyLookById } from './engine/legacyLooks';
import { applyLook, clearLook, LOOK_GROUP_LABELS, LOOK_GROUPS, lookById, lookEdited, LOOKS, LOOKS_SOURCE } from './engine/looks';
import { defaultRecipe, type Recipe } from './engine/recipe';
import { Group, SliderRow, SwitchRow, type Change } from './controls';
import { FOCUS } from './focus';
import type { PhotoSession } from './session';
import { sliderInfo } from './sliderInfo';
import { useRecipeThumbs } from './thumbs';
import type { SliderDef } from './tools';

/** Presets past this many show their name without a render, so a long list costs no more than this. */
const PRESET_THUMBS = 24;

const AMOUNT_INFO = { id: 'look-amount', label: 'Amount', min: 0, max: 100, step: 1, format: (v: number) => `${v}%`, ...sliderInfo('amount') };

/** Amount of a look of today: it applies the look again at that strength (a legacy look is blended instead). */
const AMOUNT: SliderDef = {
  ...AMOUNT_INFO,
  get: (r) => Math.round((r.look?.amount ?? 1) * 100),
  set: (r, v) => {
    const look = lookById(r.look?.id);
    if (look) return applyLook(r, look, v / 100);
    return r.look ? { ...r, look: { ...r.look, amount: v / 100 } } : r;
  },
  hint: 'How strongly the look applies',
};

/** A preset applied to this photo: its adjustments, this photo's framing, spots and masks. */
function withPreset(recipe: Recipe, preset: Recipe): Recipe {
  return { ...preset, geometry: recipe.geometry, heal: recipe.heal, masks: recipe.masks };
}

/** The recipe with a look chosen (or none): a look writes its values at full strength; "No look" puts them back to neutral. */
function withLook(recipe: Recipe, id: string | null): Recipe {
  const look = lookById(id);
  if (look) return applyLook(recipe, look, 1);
  // Leaving a look of today puts its values back to neutral; with a legacy look or none, the sliders are the person's own.
  return lookById(recipe.look?.id) ? clearLook(recipe) : { ...recipe, look: null };
}

interface LooksSectionProps {
  session: PhotoSession | null;
  recipe: Recipe;
  onChange: Change;
  onCommit: () => void;
  /** Shows a recipe on the photo while a look or preset is pointed at, or stops (null). */
  onPreview: (recipe: Recipe | null) => void;
  phone?: boolean;
}

interface TileProps {
  id: string;
  name: string;
  /** The one-line description, shown on pointing. */
  note?: string;
  vivid?: boolean;
  thumb: string | undefined;
  chosen: boolean;
  onChoose: () => void;
  onPoint: (on: boolean) => void;
  onDelete?: () => void;
  phone: boolean;
}

/** One look or preset: its render of this photo and its name. */
function Tile({ id, name, note, vivid = false, thumb, chosen, onChoose, onPoint, onDelete, phone }: TileProps) {
  return (
    <div className={`group/tile relative flex flex-col ${phone ? 'w-[86px] flex-none' : ''}`}>
      <button
        type="button"
        aria-pressed={chosen}
        data-look={id}
        title={note}
        onClick={onChoose}
        onPointerEnter={() => onPoint(true)}
        onPointerLeave={() => onPoint(false)}
        onFocus={() => onPoint(true)}
        onBlur={() => onPoint(false)}
        className={`flex flex-col gap-1 rounded-[12px] p-1 text-left text-[12px] leading-4 hover:bg-[var(--hover)] ${FOCUS} ${chosen ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-2)]'}`}
      >
        <span
          aria-hidden="true"
          className={`relative block aspect-[4/3] w-full overflow-hidden rounded-[9px] bg-[var(--paper-3)] bg-cover bg-center ${chosen ? 'ring-2 ring-[var(--coral)] ring-offset-2 ring-offset-[var(--paper)]' : ''}`}
          style={{ backgroundImage: thumb ? `url(${thumb})` : undefined }}
        >
          {vivid ? <span className="absolute bottom-1 left-1 rounded-full bg-[var(--paper)] px-1.5 text-[10.5px] font-semibold leading-4 text-[var(--ink)]">Vivid</span> : null}
          {chosen ? (
            <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--coral)] text-white">
              <Check className="h-3 w-3" aria-hidden="true" />
            </span>
          ) : null}
        </span>
        <span className="truncate px-0.5">
          {name}
          {vivid ? <span className="sr-only">, vivid</span> : null}
        </span>
      </button>
      {onDelete ? (
        <button
          type="button"
          aria-label={`Delete preset ${name}`}
          title="Delete preset"
          onClick={onDelete}
          className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--paper)] text-[var(--ink)] opacity-0 shadow-[var(--shadow-pill)] group-hover/tile:opacity-100 focus-visible:opacity-100 ${FOCUS}`}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

export function LooksSection({ session, recipe, onChange, onCommit, onPreview, phone = false }: LooksSectionProps) {
  const presets = usePhotoEditStore((s) => s.presets);
  const [name, setName] = useState('');
  // The person's presets are read from the server the first time the tool shows.
  useEffect(() => void usePhotoEditStore.getState().load(), []);
  // The renders follow the framing only, so moving a slider never makes them again.
  const geometry = recipe.geometry;
  const entries = useMemo(
    () => [
      { id: 'none', recipe: { ...defaultRecipe(), geometry } },
      ...LOOKS.map((l) => {
        const r = applyLook({ ...defaultRecipe(), geometry }, l, 1);
        return { id: l.id, recipe: { ...r, effects: { ...r.effects, grain: 0 } } };
      }),
      ...presets.slice(0, PRESET_THUMBS).map((p) => ({ id: `preset:${p.id}`, recipe: { ...p.recipe, geometry } })),
    ],
    [geometry, presets],
  );
  const thumbs = useRecipeThumbs(session, entries, 96);
  const current = lookById(recipe.look?.id);
  const legacy = current ? null : legacyLookById(recipe.look?.id);
  const choose = (id: string | null) => {
    onPreview(null);
    onChange(withLook(recipe, id));
  };
  const point = (next: Recipe) => (on: boolean) => onPreview(on ? next : null);
  const grid = phone ? 'flex gap-1 overflow-x-auto pb-1' : 'grid grid-cols-3 gap-1';
  const lookTile = (id: string | null, label: string, vivid = false, note?: string) => (
    <Tile key={id ?? 'none'} id={id ?? 'none'} name={label} note={note} vivid={vivid} thumb={thumbs[id ?? 'none']} chosen={(recipe.look?.id ?? null) === id} onChoose={() => choose(id)} onPoint={point(withLook(recipe, id))} phone={phone} />
  );

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (usePhotoEditStore.getState().addPreset(name, recipe)) setName('');
    else toastError(`You can keep ${MAX_PRESETS} presets. Delete one to save another.`);
  };

  return (
    <div className="flex flex-col gap-3">
      {recipe.look && current ? (
        <div className="flex flex-col rounded-[14px] bg-[var(--paper-2)] p-1">
          <p className="m-0 px-2 pt-1.5 text-[13px] font-semibold">
            {current.name}
            {current.retiredFor ? <span className="font-normal text-[var(--ink-2)]"> · earlier look</span> : null}
            {lookEdited(recipe) ? <span className="font-normal text-[var(--ink-2)]"> · edited</span> : null}
          </p>
          <p className="m-0 px-2 text-[12px] leading-4 text-[var(--ink-2)]">{current.note}</p>
          <SliderRow def={AMOUNT} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} resetTo={100} />
        </div>
      ) : null}
      {recipe.look && legacy ? (
        <div className="flex flex-col rounded-[14px] bg-[var(--paper-2)] p-1">
          <p className="m-0 px-2 pt-1.5 text-[13px] font-semibold">
            {legacy.name}
            <span className="font-normal text-[var(--ink-2)]"> · earlier look</span>
          </p>
          <SliderRow def={AMOUNT} recipe={recipe} onChange={onChange} onCommit={onCommit} stacked={phone} resetTo={100} />
          <SwitchRow
            id="look-grain"
            label="Film grain"
            hint="The look's own grain, strongest in the midtones"
            checked={recipe.look.grain}
            onChange={(on) => recipe.look && onChange({ ...recipe, look: { ...recipe.look, grain: on } })}
          />
        </div>
      ) : null}
      <div className={grid}>{lookTile(null, 'No look')}</div>
      {LOOK_GROUPS.map((g) => (
        <section key={g} aria-label={LOOK_GROUP_LABELS[g]} className="flex flex-col gap-1">
          <h3 className="m-0 pl-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">{LOOK_GROUP_LABELS[g]}</h3>
          <div className={grid}>{LOOKS.filter((l) => l.group === g).map((l) => lookTile(l.id, l.name, l.vivid, l.note))}</div>
        </section>
      ))}
      <Group title="Your presets" resettable={false}>
        {presets.length > 0 ? (
          <div className={grid}>
            {presets.map((p) => (
              <Tile
                key={p.id}
                id={`preset:${p.id}`}
                name={p.name}
                thumb={thumbs[`preset:${p.id}`]}
                chosen={false}
                onChoose={() => {
                  onPreview(null);
                  onChange(withPreset(recipe, p.recipe));
                }}
                onPoint={point(withPreset(recipe, p.recipe))}
                onDelete={() => usePhotoEditStore.getState().removePreset(p.id)}
                phone={phone}
              />
            ))}
          </div>
        ) : (
          <p className="m-0 px-2 text-[12px] text-[var(--ink-2)]">Save an edit you like to use it on other photos, on any of your devices. Presets leave out the crop, spots and masks.</p>
        )}
        <form onSubmit={save} className="flex gap-1.5 px-1 pt-1">
          <label htmlFor="preset-name" className="sr-only">
            Preset name
          </label>
          <input
            id="preset-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name this edit"
            maxLength={60}
            className={`h-9 min-w-0 flex-1 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[13px] text-[var(--ink)] placeholder:text-[var(--ink-2)] ${FOCUS}`}
          />
          <button type="submit" disabled={name.trim() === ''} className={`flex h-9 items-center gap-1 rounded-full border border-[var(--line-2)] px-3 text-[13px] hover:bg-[var(--hover)] disabled:opacity-40 ${FOCUS}`}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Save preset
          </button>
        </form>
      </Group>
      <p className="m-0 px-2 text-[11.5px] leading-4 text-[var(--ink-2)]">
        The film looks are Lightroom presets of{' '}
        <a href={LOOKS_SOURCE.url} target="_blank" rel="noreferrer" className={`underline ${FOCUS}`}>
          {LOOKS_SOURCE.project}
        </a>{' '}
        ({LOOKS_SOURCE.license} licence, commit {LOOKS_SOURCE.commit}), turned into these sliders. Not affiliated with the film makers.
      </p>
    </div>
  );
}
