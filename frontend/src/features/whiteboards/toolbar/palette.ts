/**
 * @file palette.ts
 * @description The colors and option lists of the whiteboard toolbar. Stroke and fill swatches are the ten named hues (Frameer's lib/hues.ts); picking a hue fill also sets its stroke. Elements always store the light-mode value; Excalidraw draws the canvas through a dark filter in dark mode, so each swatch also names how that value looks there (`dark`), and the toolbar shows the one that matches what the canvas draws.
 * Based on planneer@a73f6b2:frontend/src/plugins/yoopta/excalidraw/ExcalidrawToolbar.tsx (the palettes) and defaults.ts
 *
 * The stored scene never
 * depends on the theme, so a board looks the same to everyone whatever their theme.
 * Used by: the property bar.
 */
import type { FillStyle, StrokeStyle } from '@excalidraw/excalidraw/element/types';
import { HUES } from '@frameer/lib/hues';

export interface Swatch {
  /** The value stored in the element. */
  value: string;
  /** How the canvas draws it in dark mode, for the swatch. */
  dark: string;
  label: string;
}

/** Excalidraw's own default stroke color; the first swatch. */
export const DEFAULT_STROKE = '#1e1e1e';

/** The Excalidraw dark-mode filter (`invert(93%) hue-rotate(180deg)`) applied to a #rrggbb value, so a swatch can show what the canvas draws. */
export function throughDarkFilter(hex: string): string {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => v * 0.07 + (1 - v) * 0.93);
  const cos = Math.cos(Math.PI);
  const sin = Math.sin(Math.PI);
  const m = [
    [0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928],
    [0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.14, 0.072 - cos * 0.072 - sin * 0.283],
    [0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072],
  ];
  const out = m.map((row) => Math.min(1, Math.max(0, row.reduce((sum, w, i) => sum + w * (c[i] ?? 0), 0))));
  return `#${out.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
}

const swatch = (value: string, label: string): Swatch => ({ value, dark: throughDarkFilter(value), label });

/** Stroke colors: the default ink, then the stroke step of each of the ten hues. Stored as light-mode hex, as Excalidraw needs. */
export const STROKE_SWATCHES: readonly Swatch[] = [
  { value: DEFAULT_STROKE, dark: '#e8e8e8', label: 'Default' },
  ...HUES.map((hue) => swatch(hue.light.stroke.toLowerCase(), hue.label)),
];

/** Fill colors: no fill, then the fill step of each of the ten hues. */
export const FILL_SWATCHES: readonly Swatch[] = [
  { value: 'transparent', dark: 'transparent', label: 'No fill' },
  ...HUES.map((hue) => swatch(hue.light.fill.toLowerCase(), hue.label)),
];

/** The stroke that goes with a hue fill (picking a fill brings its stroke along); undefined for any other background. */
export function strokeForFill(fill: string): string | undefined {
  const hue = HUES.find((h) => h.light.fill.toLowerCase() === fill.toLowerCase());
  return hue?.light.stroke.toLowerCase();
}

export const STROKE_WIDTHS = [
  { value: 1, label: 'Thin' },
  { value: 2, label: 'Medium' },
  { value: 4, label: 'Bold' },
] as const;

export const STROKE_STYLES: readonly { value: StrokeStyle; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
];

export const FILL_STYLES: readonly { value: FillStyle; label: string }[] = [
  { value: 'hachure', label: 'Hachure' },
  { value: 'cross-hatch', label: 'Cross-hatch' },
  { value: 'solid', label: 'Solid' },
  { value: 'zigzag', label: 'Zigzag' },
];

export const FONT_SIZES = [
  { value: 16, label: 'Small' },
  { value: 20, label: 'Medium' },
  { value: 28, label: 'Large' },
  { value: 36, label: 'Very large' },
] as const;

/** Excalidraw's font family ids: Excalifont (hand-drawn), Nunito (normal) and Cascadia (code). */
export const FONT_FAMILIES = [
  { value: 5, label: 'Hand-drawn' },
  { value: 6, label: 'Normal' },
  { value: 3, label: 'Code' },
] as const;

export const ROUGHNESS = [
  { value: 0, label: 'Architect' },
  { value: 1, label: 'Artist' },
  { value: 2, label: 'Cartoonist' },
] as const;

export const TEXT_ALIGNS = [
  { value: 'left', label: 'Align left' },
  { value: 'center', label: 'Align center' },
  { value: 'right', label: 'Align right' },
] as const;


export const ARROW_TYPES = [
  { value: 'sharp', label: 'Sharp' },
  { value: 'round', label: 'Round' },
  { value: 'elbow', label: 'Elbow' },
] as const;

/** Excalidraw's arrowhead names; `null` is no head. */
export const ARROWHEADS = [
  { value: null, label: 'None' },
  { value: 'arrow', label: 'Arrow' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'bar', label: 'Bar' },
  { value: 'dot', label: 'Dot' },
] as const;
