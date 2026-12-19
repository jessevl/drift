/**
 * @file localTools.ts
 * @description The heal and mask tools' state and their recipe edits: what is selected (a spot, a mask, one of its components), the settings that new spots and brush strokes take (size, feather, flow, opacity, heal or clone, paint or erase), whether the mask overlay shows, the labels of kinds and operations, the selected mask's sliders, and pure functions that add, change and remove masks, components and spots.
 * Used by: the photo editor, the Masks and Heal sections, the stage overlay.
 */
import { useMemo, useState } from 'react';
import { newComponent, newMask, MAX_BRUSH_LAYERS, MAX_COMPONENTS, MAX_MASKS, MAX_SPOTS, type HealSpot, type Mask, type MaskAdjust, type MaskComponent, type MaskKind, type MaskOp } from './engine/local';
import type { Recipe } from './engine/recipe';
import { CircleDot, Paintbrush, Pipette, Rows3, SunMoon, type LucideIcon } from '@/items/icons/lucide';
import { sliderInfo } from './sliderInfo';
import { signed, type SliderDef } from './tools';

export const KIND_LABELS: Record<MaskKind, string> = { linear: 'Linear gradient', radial: 'Radial gradient', brush: 'Brush', luminance: 'Luminance range', color: 'Color range' };
export const KINDS: MaskKind[] = ['linear', 'radial', 'brush', 'luminance', 'color'];
/** The icon of each kind of mask and what it selects. */
export const KIND_INFO: Record<MaskKind, { icon: LucideIcon; hint: string; howTo: string }> = {
  linear: { icon: Rows3, hint: 'Fades across the photo, like a sky', howTo: 'Drag the pins on the photo: the effect is full at the first and gone at the second.' },
  radial: { icon: CircleDot, hint: 'An oval, like a face or a subject', howTo: 'Drag the pins on the photo to move and size the oval.' },
  brush: { icon: Paintbrush, hint: 'Paint exactly where it applies', howTo: 'Paint on the photo. Switch to Erase to take strokes away.' },
  luminance: { icon: SunMoon, hint: 'Only tones in a range of brightness', howTo: 'Set the range of tones below; turn on the overlay (O) to see it.' },
  color: { icon: Pipette, hint: 'Only areas of one color', howTo: 'Pick a color, then click it on the photo.' },
};
export const OP_LABELS: Record<MaskOp, string> = { add: 'Add', subtract: 'Subtract', intersect: 'Intersect' };

export interface HealSettings {
  mode: HealSpot['mode'];
  /** Radius in percent of the long edge. */
  size: number;
  feather: number;
  opacity: number;
}

export interface BrushSettings {
  erase: boolean;
  /** Radius in percent of the long edge. */
  size: number;
  feather: number;
  flow: number;
}

export interface LocalSelection {
  spot: number | null;
  mask: number | null;
  component: number | null;
}

/** The tools' state for one editor session. */
export function useLocalTools() {
  const [heal, setHeal] = useState<HealSettings>({ mode: 'heal', size: 2, feather: 50, opacity: 100 });
  const [brush, setBrush] = useState<BrushSettings>({ erase: false, size: 4, feather: 60, flow: 100 });
  const [selection, setSelection] = useState<LocalSelection>({ spot: null, mask: null, component: null });
  const [overlay, setOverlay] = useState(false);
  /** True while the next click on the photo picks the selected colour range's colour. */
  const [pickingColor, setPickingColor] = useState(false);
  return useMemo(
    () => ({ heal, setHeal, brush, setBrush, selection, setSelection, overlay, setOverlay, pickingColor, setPickingColor }),
    [heal, brush, selection, overlay, pickingColor],
  );
}

export type LocalTools = ReturnType<typeof useLocalTools>;

// --- Recipe edits ----------------------------------------------------------------------------------------------------

const brushCount = (masks: Mask[]) => masks.reduce((n, m) => n + m.components.filter((c) => c.kind === 'brush').length, 0);

/** Whether another mask, or another component of a kind, fits within the limits. */
export function canAddMask(r: Recipe, kind: MaskKind): boolean {
  return r.masks.length < MAX_MASKS && (kind !== 'brush' || brushCount(r.masks) < MAX_BRUSH_LAYERS);
}

export function canAddComponent(r: Recipe, mask: number, kind: MaskKind): boolean {
  const m = r.masks[mask];
  return !!m && m.components.length < MAX_COMPONENTS && (kind !== 'brush' || brushCount(r.masks) < MAX_BRUSH_LAYERS);
}

export function addMask(r: Recipe, kind: MaskKind): Recipe {
  return { ...r, masks: [...r.masks, newMask(kind, r.masks)] };
}

export function updateMask(r: Recipe, i: number, change: (m: Mask) => Mask): Recipe {
  return { ...r, masks: r.masks.map((m, k) => (k === i ? change(m) : m)) };
}

export function removeMask(r: Recipe, i: number): Recipe {
  return { ...r, masks: r.masks.filter((_, k) => k !== i) };
}

export function addComponent(r: Recipe, mask: number, kind: MaskKind, op: MaskOp = 'add'): Recipe {
  return updateMask(r, mask, (m) => ({ ...m, components: [...m.components, newComponent(kind, op)] }));
}

export function updateComponent(r: Recipe, mask: number, i: number, change: (c: MaskComponent) => MaskComponent): Recipe {
  return updateMask(r, mask, (m) => ({ ...m, components: m.components.map((c, k) => (k === i ? change(c) : c)) }));
}

/** Removes a component; a mask left with none is removed too. */
export function removeComponent(r: Recipe, mask: number, i: number): Recipe {
  const m = r.masks[mask];
  if (!m || m.components.length <= 1) return removeMask(r, mask);
  return updateMask(r, mask, (x) => ({ ...x, components: x.components.filter((_, k) => k !== i) }));
}

export function canAddSpot(r: Recipe): boolean {
  return r.heal.length < MAX_SPOTS;
}

export function updateSpot(r: Recipe, i: number, change: (s: HealSpot) => HealSpot): Recipe {
  return { ...r, heal: r.heal.map((s, k) => (k === i ? change(s) : s)) };
}

export function removeSpot(r: Recipe, i: number): Recipe {
  return { ...r, heal: r.heal.filter((_, k) => k !== i) };
}

/** What a mask is made of, for its row: "Radial gradient, Brush". */
export function maskSummary(m: Mask): string {
  return [...new Set(m.components.map((c) => KIND_LABELS[c.kind]))].join(', ');
}

// --- Sliders ---------------------------------------------------------------------------------------------------------

const ADJUST: { key: keyof MaskAdjust; label: string }[] = [
  { key: 'exposure', label: 'Exposure' },
  { key: 'contrast', label: 'Contrast' },
  { key: 'highlights', label: 'Highlights' },
  { key: 'shadows', label: 'Shadows' },
  { key: 'temp', label: 'Temperature' },
  { key: 'tint', label: 'Tint' },
  { key: 'saturation', label: 'Saturation' },
  { key: 'clarity', label: 'Clarity' },
];

/** The selected mask's Amount and its eight adjustments, as sliders on the recipe. */
export function maskSliders(i: number): { amount: SliderDef; adjust: SliderDef[] } {
  const get = (r: Recipe) => r.masks[i];
  return {
    amount: {
      id: `mask-${i}-amount`,
      label: 'Amount',
      min: 0,
      max: 100,
      step: 1,
      get: (r) => get(r)?.amount ?? 0,
      set: (r, v) => updateMask(r, i, (m) => ({ ...m, amount: v })),
      format: (v) => `${Math.round(v)}%`,
      ...sliderInfo('amount'),
    },
    adjust: ADJUST.map(({ key, label }) => ({
      id: `mask-${i}-${key}`,
      label,
      min: key === 'exposure' ? -4 : -100,
      max: key === 'exposure' ? 4 : 100,
      step: key === 'exposure' ? 0.05 : 1,
      get: (r: Recipe) => get(r)?.adjust[key] ?? 0,
      set: (r: Recipe, v: number) => updateMask(r, i, (m) => ({ ...m, adjust: { ...m.adjust, [key]: v } })),
      format: key === 'exposure' ? (v: number) => signed(v, 2) : undefined,
      ...sliderInfo(key),
    })),
  };
}

/** A component's own sliders (the shape settings kept in the recipe). */
export function componentSliders(mask: number, i: number, c: MaskComponent): SliderDef[] {
  const def = (key: string, label: string, min: number, max: number, read: (c: MaskComponent) => number, write: (c: MaskComponent, v: number) => MaskComponent): SliderDef => ({
    id: `mask-${mask}-c${i}-${key}`,
    label,
    min,
    max,
    step: 1,
    get: (r) => {
      const x = r.masks[mask]?.components[i];
      return x ? read(x) : 0;
    },
    set: (r, v) => updateComponent(r, mask, i, (x) => write(x, v)),
    ...sliderInfo(key === 'lo' ? 'from' : key === 'hi' ? 'to' : key),
  });
  if (c.kind === 'radial') return [def('feather', 'Feather', 0, 100, (x) => (x.kind === 'radial' ? x.feather : 0), (x, v) => (x.kind === 'radial' ? { ...x, feather: v } : x))];
  if (c.kind === 'luminance')
    return [
      def('lo', 'From', 0, 100, (x) => (x.kind === 'luminance' ? x.lo : 0), (x, v) => (x.kind === 'luminance' ? { ...x, lo: Math.min(v, x.hi) } : x)),
      def('hi', 'To', 0, 100, (x) => (x.kind === 'luminance' ? x.hi : 0), (x, v) => (x.kind === 'luminance' ? { ...x, hi: Math.max(v, x.lo) } : x)),
      def('smooth', 'Smoothness', 0, 100, (x) => (x.kind === 'luminance' ? x.smooth : 0), (x, v) => (x.kind === 'luminance' ? { ...x, smooth: v } : x)),
    ];
  if (c.kind === 'color') return [def('range', 'Range', 0, 100, (x) => (x.kind === 'color' ? x.range : 0), (x, v) => (x.kind === 'color' ? { ...x, range: v } : x))];
  return [];
}

/** Slider shapes for the brush and heal settings (tool state, not the recipe). */
export const SETTING = {
  brushSize: { id: 'brush-size', label: 'Size', min: 0.5, max: 25, step: 0.5, format: (v: number) => `${v}%`, ...sliderInfo('size') },
  feather: { id: 'tool-feather', label: 'Feather', min: 0, max: 100, step: 1, ...sliderInfo('feather') },
  flow: { id: 'brush-flow', label: 'Flow', min: 1, max: 100, step: 1, ...sliderInfo('flow') },
  spotSize: { id: 'spot-size', label: 'Size', min: 0.3, max: 15, step: 0.1, format: (v: number) => `${v}%`, ...sliderInfo('size') },
  opacity: { id: 'spot-opacity', label: 'Opacity', min: 0, max: 100, step: 1, ...sliderInfo('opacity') },
};
