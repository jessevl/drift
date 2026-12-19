/**
 * @file styleControls.ts
 * @description Which style controls the toolbar shows for the selection or the tool in use, with their options, their current value and whether a mixed selection disagrees on them. Data only, so the dropdown bar, the phone sheet and the More menu draw the same controls, and the mixed-selection rule is tested without a canvas.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawToolbar.tsx (the property sub-bar)
 *
 * Used by: StyleGroup.
 */
import type { StylePatch } from './editElements';
import {
  ARROWHEADS,
  ARROW_TYPES,
  FILL_STYLES,
  FILL_SWATCHES,
  FONT_FAMILIES,
  FONT_SIZES,
  ROUGHNESS,
  STROKE_STYLES,
  STROKE_SWATCHES,
  strokeForFill,
  STROKE_WIDTHS,
  TEXT_ALIGNS,
  type Swatch,
} from './palette';
import { capabilitiesOf, categoryOf, type StyleValues, type ToolbarState } from './toolbarState';

export interface ColorControl {
  kind: 'color';
  id: string;
  label: string;
  swatches: readonly Swatch[];
  value: string;
  mixed: boolean;
  apply: (value: string) => StylePatch;
}

export interface OptionControl {
  kind: 'options';
  id: string;
  label: string;
  options: readonly { value: string | number | boolean | null; label: string }[];
  /** The current value; `undefined` when a mixed selection disagrees, so no option shows as current. */
  value: string | number | boolean | null | undefined;
  /** What the dropdown button shows. */
  face: string;
  apply: (value: string | number | boolean | null) => StylePatch;
}

export interface OpacityControl {
  kind: 'opacity';
  id: string;
  label: string;
  value: number;
  mixed: boolean;
  apply: (value: number) => StylePatch;
}

export type StyleControl = ColorControl | OptionControl | OpacityControl;

const MIXED_FACE = 'Mixed';

function labelOf(options: readonly { value: unknown; label: string }[], value: unknown, fallback: string): string {
  return options.find((option) => option.value === value)?.label ?? fallback;
}

/** An option control whose value is shown as mixed when the selection disagrees. */
function options(
  id: string,
  label: string,
  list: readonly { value: string | number | boolean | null; label: string }[],
  value: string | number | boolean | null,
  mixed: boolean,
  apply: OptionControl['apply'],
): OptionControl {
  return { kind: 'options', id, label, options: list, value: mixed ? undefined : value, face: mixed ? MIXED_FACE : labelOf(list, value, label), apply };
}

const ROUNDED = [
  { value: false, label: 'Sharp' },
  { value: true, label: 'Round' },
] as const;

/** The controls for the toolbar state, in bar order. Empty when nothing is selected and the tool does not draw. */
export function styleControls(state: ToolbarState): StyleControl[] {
  const category = categoryOf(state.tool, state.selected);
  const caps = capabilitiesOf(category);
  const style: StyleValues = state.style;
  const mixed = (key: keyof Omit<StyleValues, 'mixed'>): boolean => style.mixed.includes(key);
  const out: StyleControl[] = [];

  if (caps.stroke) out.push({ kind: 'color', id: 'stroke', label: 'Stroke color', swatches: STROKE_SWATCHES, value: style.strokeColor, mixed: mixed('strokeColor'), apply: (strokeColor) => ({ strokeColor }) });
  if (caps.fill) {
    out.push({ kind: 'color', id: 'fill', label: 'Fill color', swatches: FILL_SWATCHES, value: style.backgroundColor, mixed: mixed('backgroundColor'), apply: (backgroundColor) => ({ backgroundColor, ...(strokeForFill(backgroundColor) ? { strokeColor: strokeForFill(backgroundColor) } : {}) }) });
    if (style.backgroundColor !== 'transparent' || mixed('backgroundColor')) {
      out.push(options('fillStyle', 'Fill style', FILL_STYLES, style.fillStyle, mixed('fillStyle'), (value) => ({ fillStyle: FILL_STYLES.find((o) => o.value === value)?.value })));
    }
  }
  if (caps.strokeWidth) out.push(options('width', 'Stroke width', STROKE_WIDTHS, style.strokeWidth, mixed('strokeWidth'), (value) => ({ strokeWidth: Number(value) })));
  if (caps.strokeStyle) out.push(options('strokeStyle', 'Stroke style', STROKE_STYLES, style.strokeStyle, mixed('strokeStyle'), (value) => ({ strokeStyle: STROKE_STYLES.find((o) => o.value === value)?.value })));
  if (caps.roughness) out.push(options('sloppiness', 'Sloppiness', ROUGHNESS, style.roughness, mixed('roughness'), (value) => ({ roughness: Number(value) })));
  if (caps.edges) out.push(options('roundness', 'Corner roundness', ROUNDED, style.rounded, mixed('rounded'), (value) => ({ rounded: value === true })));
  if (caps.text) {
    out.push(options('fontFamily', 'Font', FONT_FAMILIES, style.fontFamily, mixed('fontFamily'), (value) => ({ fontFamily: Number(value) })));
    out.push(options('fontSize', 'Font size', FONT_SIZES, style.fontSize, mixed('fontSize'), (value) => ({ fontSize: Number(value) })));
    out.push(options('textAlign', 'Text alignment', TEXT_ALIGNS, style.textAlign, mixed('textAlign'), (value) => ({ textAlign: TEXT_ALIGNS.find((o) => o.value === value)?.value })));
  }
  if (category === 'line' && (state.tool === 'arrow' || state.selected.some((element) => element.type === 'arrow'))) {
    out.push(options('arrowType', 'Arrow type', ARROW_TYPES, style.arrowType, false, (value) => ({ arrowType: ARROW_TYPES.find((o) => o.value === value)?.value })));
    out.push(options('startArrowhead', 'Arrow start', ARROWHEADS, style.startArrowhead, mixed('startArrowhead'), (value) => ({ startArrowhead: value === null ? null : String(value) })));
    out.push(options('endArrowhead', 'Arrow end', ARROWHEADS, style.endArrowhead, mixed('endArrowhead'), (value) => ({ endArrowhead: value === null ? null : String(value) })));
  }
  if (caps.opacity) out.push({ kind: 'opacity', id: 'opacity', label: 'Opacity', value: style.opacity, mixed: mixed('opacity'), apply: (opacity) => ({ opacity }) });
  return out;
}
