/**
 * @file looks.ts
 * @description The looks (film and creative): Lightroom presets of EmulsionPresets (MIT) converted by `make looks-import` into the editor's own slider values (shared/looks/*.json, generated into src/generated/looks.ts). A look is not a hidden profile: applying one writes its values into the recipe's visible controls (profile, light, presence, curves, colour and B&W mixers, grading, effects with grain, halation and bloom), scaled from neutral by Amount like Lightroom's preset Amount, and the recipe keeps only its id and amount to name it. Moving a slider afterwards marks the look as edited. Retired looks (shared/looks/retired, nearly the same as an offered one) are no longer offered, but a recipe that names one keeps its name, Amount and "edited" state; it renders from its sliders, so exactly as before.
 * Used by: the looks picker, the guardrail tests, `make looks-sheet`.
 */
import { LOOK_FILES, RETIRED_LOOK_FILES } from '@/generated/looks';
import { BANDS, defaultRecipe, readRecipe, RECIPE_VERSION, type Recipe } from './recipe';
import LOOK_LIMITS from './lookLimits.json';

export type LookGroup = 'negative' | 'slide' | 'mono' | 'creative';

export const LOOK_GROUPS: readonly LookGroup[] = ['negative', 'slide', 'mono', 'creative'];

export const LOOK_GROUP_LABELS: Record<LookGroup, string> = { negative: 'Colour negative', slide: 'Slide', mono: 'Black and white', creative: 'Creative' };

/** Where the looks come from, for the credit in the picker. */
export const LOOKS_SOURCE = { project: 'EmulsionPresets', url: 'https://github.com/peva3/EmulsionPresets', commit: '0cdb71c', license: 'MIT' };

/** The parts of a recipe a look sets; everything else (white balance, crop, spots, masks) stays the photo's own. */
export type LookSettings = Pick<Recipe, 'profile' | 'light' | 'curve' | 'mixer' | 'bw' | 'grading'> & {
  color: Pick<Recipe['color'], 'vibrance' | 'saturation'>;
  effects: Recipe['effects'];
};

export interface Look {
  id: string;
  name: string;
  group: LookGroup;
  note: string;
  /** The preset file it was converted from. */
  file: string;
  /** A bold look (past the general guardrail limits on colour change), labelled Vivid in the picker. */
  vivid: boolean;
  /** For a retired look, the offered look it renders nearly the same as; null for an offered one. */
  retiredFor: string | null;
  settings: LookSettings;
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

/** The look-controlled parts of a recipe. */
function settingsOf(r: Recipe): LookSettings {
  return {
    profile: r.profile,
    light: { ...r.light },
    color: { vibrance: r.color.vibrance, saturation: r.color.saturation },
    curve: { ...r.curve },
    mixer: r.mixer,
    bw: r.bw,
    grading: r.grading,
    effects: { ...r.effects },
  };
}

const vividIds = new Set(Object.entries(LOOK_LIMITS as Record<string, unknown>).filter(([, v]) => obj(v).vivid === true).map(([id]) => id));

/** A look from its file; its settings are read like a recipe, so every value is clamped to its slider's range. */
export function readLook(input: unknown): Look | null {
  const o = obj(input);
  if (typeof o.id !== 'string' || typeof o.name !== 'string') return null;
  const group: LookGroup = LOOK_GROUPS.find((g) => g === o.group) ?? 'negative';
  return {
    id: o.id,
    name: o.name,
    group,
    note: typeof o.note === 'string' ? o.note : '',
    file: typeof obj(o.source).file === 'string' ? String(obj(o.source).file) : '',
    vivid: vividIds.has(o.id),
    retiredFor: typeof o.retired === 'string' ? o.retired : null,
    settings: settingsOf(readRecipe({ ...obj(o.settings), v: RECIPE_VERSION })),
  };
}

/** The looks the picker offers, in their display order. */
export const LOOKS: Look[] = LOOK_FILES.map(readLook).filter((l): l is Look => l !== null);

/** Looks the picker does not offer, known for the recipes that name them. */
export const RETIRED_LOOKS: Look[] = RETIRED_LOOK_FILES.map(readLook).filter((l): l is Look => l !== null && l.retiredFor !== null);

/** A look of today by id, offered or retired. */
export function lookById(id: string | null | undefined): Look | null {
  return LOOKS.find((l) => l.id === id) ?? RETIRED_LOOKS.find((l) => l.id === id) ?? null;
}

const mix = (from: number, to: number, t: number, digits = 2) => Math.round((from + (to - from) * t) * 10 ** digits) / 10 ** digits;

/** Every number of `to` moved from `from` by t (0 to 1), field by field; hues are taken as they are. */
function mixSettings(from: LookSettings, to: LookSettings, t: number): LookSettings {
  const curve = (pts: [number, number][]) => pts.map(([x, y]): [number, number] => [x, mix(x, y, t, 4)]);
  const wheel = (key: 'shadows' | 'midtones' | 'highlights' | 'global') => ({ h: to.grading[key].h, c: mix(from.grading[key].c, to.grading[key].c, t), l: mix(from.grading[key].l, to.grading[key].l, t) });
  const each = <T extends object>(a: T, b: T): T => {
    const at = (o: T, k: string) => (o as Record<string, unknown>)[k];
    return Object.fromEntries(Object.keys(b).map((k) => [k, mix(Number(at(a, k) ?? 0), Number(at(b, k) ?? 0), t)])) as T;
  };
  return {
    profile: t > 0 ? to.profile : from.profile,
    light: each(from.light, to.light),
    color: each(from.color, to.color),
    curve: { rgb: curve(to.curve.rgb), r: curve(to.curve.r), g: curve(to.curve.g), b: curve(to.curve.b), shadows: mix(from.curve.shadows, to.curve.shadows, t), darks: mix(from.curve.darks, to.curve.darks, t), lights: mix(from.curve.lights, to.curve.lights, t), highlights: mix(from.curve.highlights, to.curve.highlights, t) },
    mixer: Object.fromEntries(BANDS.map((b) => [b, each(from.mixer[b], to.mixer[b])])) as LookSettings['mixer'],
    bw: each(from.bw, to.bw),
    grading: { shadows: wheel('shadows'), midtones: wheel('midtones'), highlights: wheel('highlights'), global: wheel('global'), balance: mix(from.grading.balance, to.grading.balance, t), blending: mix(from.grading.blending, to.grading.blending, t) },
    effects: each(from.effects, to.effects),
  };
}

function withSettings(r: Recipe, s: LookSettings): Recipe {
  return { ...r, profile: s.profile, light: s.light, color: { ...r.color, ...s.color }, curve: s.curve, mixer: s.mixer, bw: s.bw, grading: s.grading, effects: s.effects };
}

const NEUTRAL: LookSettings = settingsOf(defaultRecipe());

/**
 * The recipe with a look applied at an amount (0 to 1): every look-controlled value goes from neutral towards the
 * look's (point curves bend from the diagonal), the profile switches as soon as the amount is above 0, and the recipe
 * names the look. The photo's white balance, crop, spots and masks stay.
 */
export function applyLook(r: Recipe, look: Look, amount: number): Recipe {
  const t = Math.min(1, Math.max(0, amount));
  return { ...withSettings(r, mixSettings(NEUTRAL, look.settings, t)), look: { id: look.id, amount: t, grain: true } };
}

/** The recipe with no look: the look-controlled values back to neutral. */
export function clearLook(r: Recipe): Recipe {
  return { ...withSettings(r, NEUTRAL), look: null };
}

/** Whether a slider the look sets has moved since the look was applied. False for a recipe without a look and for the legacy looks. */
export function lookEdited(r: Recipe): boolean {
  const look = lookById(r.look?.id);
  if (!look || !r.look) return false;
  return JSON.stringify(settingsOf(r)) !== JSON.stringify(settingsOf(applyLook(r, look, r.look.amount)));
}
