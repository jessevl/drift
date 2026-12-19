/**
 * @file hints.ts
 * @description What a tool holds, in words ("−1.2° · 4:3", "RGB · 2 points", "3 spots", "2 masks"): the tool list reads them to mark the tools with changes. And the camera facts under the histogram.
 * Used by: the tool list, the photo editor.
 */
import { RATIOS } from './engine/geometry';
import type { Recipe } from './engine/recipe';

const CURVE_CHANNELS = [
  { id: 'rgb', label: 'RGB' },
  { id: 'r', label: 'Red' },
  { id: 'g', label: 'Green' },
  { id: 'b', label: 'Blue' },
] as const;


/** The closed section's hint: "−1.2° · 4:3". */
export function cropHint(r: Recipe): string {
  const g = r.geometry;
  const parts: string[] = [];
  if (g.angle !== 0) parts.push(`${g.angle > 0 ? '' : '−'}${Math.abs(g.angle).toFixed(1)}°`);
  if (g.rotate) parts.push(`${g.rotate}°`);
  if (g.ratio !== 'free') parts.push(RATIOS.find((x) => x.id === g.ratio)?.label ?? g.ratio);
  else if (g.crop.w < 1 || g.crop.h < 1) parts.push('Cropped');
  if (g.flipH || g.flipV) parts.push('Flipped');
  return parts.join(' · ') || 'None';
}

/** The closed section's hint: "RGB · 2 points". */
export function curveHint(r: Recipe): string {
  const parts = CURVE_CHANNELS.filter((c) => r.curve[c.id].length > 2 || r.curve[c.id].some(([x, y]) => x !== y)).map((c) => `${c.label} · ${r.curve[c.id].length - 2} points`);
  if (r.curve.shadows || r.curve.darks || r.curve.lights || r.curve.highlights) parts.push('Regions');
  return parts.join(', ') || 'None';
}


/** The closed Heal section's hint: "3 spots". */
export function healHint(r: Recipe): string {
  return r.heal.length === 0 ? 'None' : `${r.heal.length} ${r.heal.length === 1 ? 'spot' : 'spots'}`;
}

/** The closed Masks section's hint: "2 masks". */
export function masksHint(r: Recipe): string {
  return r.masks.length === 0 ? 'None' : `${r.masks.length} ${r.masks.length === 1 ? 'mask' : 'masks'}`;
}

/** The camera facts under the histogram: "ISO 50", "24 mm", "ƒ/1.8", "1/1250 s". */
export function cameraFacts(meta: unknown): string[] {
  const exif = typeof meta === 'object' && meta !== null ? (meta as { exif?: unknown }).exif : undefined;
  if (typeof exif !== 'object' || exif === null) return [];
  const f = exif as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const out: string[] = [];
  if (num(f.iso)) out.push(`ISO ${num(f.iso)}`);
  if (num(f.focalLength)) out.push(`${num(f.focalLength)} mm`);
  if (num(f.aperture)) out.push(`ƒ/${num(f.aperture)}`);
  if (typeof f.shutter === 'string' && f.shutter.trim()) out.push(`${f.shutter.trim()} s`);
  return out;
}
