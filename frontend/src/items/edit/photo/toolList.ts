/**
 * @file toolList.ts
 * @description The editor's eight tools as data: id, label, icon, one line of what the tool is for, and its key; which tools hold changes (the rail marks them with a dot) and what each tool's Reset puts back. The desktop rail and the phone's tool tabs draw from the same list.
 * Used by: the tool rail, the tool panel, the photo editor's shortcuts and the shortcut list.
 */
import { Bandage, Blend, Crop, Film, Palette, Spline, SunMedium, WandSparkles, type LucideIcon } from '@/items/icons/lucide';
import { cropHint, curveHint } from './hints';
import { clearLook, lookById } from './engine/looks';
import { defaultRecipe, type Recipe } from './engine/recipe';
import { BLOOM, bwMixed, changed, COLOR, editedBands, EFFECTS, GRAIN, graded, HALATION, LIGHT, resetAll, WHITE_BALANCE } from './tools';

export type ToolId = 'looks' | 'light' | 'color' | 'curve' | 'effects' | 'crop' | 'heal' | 'masks';

export interface ToolDef {
  id: ToolId;
  label: string;
  icon: LucideIcon;
  /** One line under the tool's title. */
  about: string;
  /** The key that opens it (besides its number). */
  key?: string;
}

export const TOOLS: ToolDef[] = [
  { id: 'looks', label: 'Looks', icon: Film, about: 'Film looks and your presets, shown on this photo' },
  { id: 'light', label: 'Light', icon: SunMedium, about: 'Brightness, contrast, highlights and shadows' },
  { id: 'color', label: 'Color', icon: Palette, about: 'Profile, white balance, color strength, mixers and grading' },
  { id: 'curve', label: 'Curve', icon: Spline, about: 'Shape the tones with a curve' },
  { id: 'effects', label: 'Effects', icon: WandSparkles, about: 'Clarity, texture, haze, vignette, grain, halation, bloom, sharpening' },
  { id: 'crop', label: 'Crop', icon: Crop, about: 'Frame, straighten, turn and flip', key: 'C' },
  { id: 'heal', label: 'Heal', icon: Bandage, about: 'Remove spots, dust and blemishes', key: 'H' },
  { id: 'masks', label: 'Masks', icon: Blend, about: 'Change only part of the photo', key: 'M' },
];

/** The tools that work on the photo itself (an overlay on the stage); the compare views wait while one is open. */
export const PHOTO_TOOLS: ReadonlySet<ToolId> = new Set(['crop', 'heal', 'masks']);

export function toolDef(id: ToolId): ToolDef {
  return TOOLS.find((t) => t.id === id) ?? (TOOLS[0] as ToolDef);
}

/** Whether a tool holds any change. */
export function toolEdited(id: ToolId, r: Recipe): boolean {
  switch (id) {
    case 'looks':
      return r.look !== null;
    case 'light':
      return changed(LIGHT, r);
    case 'color':
      return r.profile !== 'color' || changed(WHITE_BALANCE, r) || changed(COLOR, r) || editedBands(r).length > 0 || bwMixed(r) || graded(r);
    case 'curve':
      return curveHint(r) !== 'None';
    case 'effects':
      return changed(EFFECTS, r) || changed(GRAIN, r) || changed(HALATION, r) || changed(BLOOM, r);
    case 'crop':
      return cropHint(r) !== 'None';
    case 'heal':
      return r.heal.length > 0;
    case 'masks':
      return r.masks.length > 0;
  }
}

/** The recipe with one tool's changes taken back. */
export function resetTool(id: ToolId, r: Recipe): Recipe {
  const d = defaultRecipe();
  switch (id) {
    case 'looks':
      // A look of today lives in the other tools' sliders, so taking it back resets them to neutral.
      return lookById(r.look?.id) ? clearLook(r) : { ...r, look: null };
    case 'light':
      return resetAll(LIGHT, r);
    case 'color':
      return { ...r, profile: d.profile, color: d.color, mixer: d.mixer, bw: d.bw, grading: d.grading };
    case 'curve':
      return { ...r, curve: d.curve };
    case 'effects':
      return resetAll(BLOOM, resetAll(HALATION, resetAll(GRAIN, resetAll(EFFECTS, r))));
    case 'crop':
      return { ...r, geometry: d.geometry };
    case 'heal':
      return { ...r, heal: [] };
    case 'masks':
      return { ...r, masks: [] };
  }
}
