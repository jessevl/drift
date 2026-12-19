/**
 * @file valueMath.ts
 * @description The arithmetic shared by the editor's tactile controls (the scrub dial, the slider, the steppers and the editable readout): clamping and rounding to a step, the keyboard's steps (arrows, Shift for ten, PageUp and PageDown for a tenth of the range, Home back to rest), a drag turned into a value (Shift or Alt for a tenth of the speed), the soft detent at the rest value, the ruler's tick spacing, and reading a typed number ("−0.5", "+12", "3,5°").
 * Used by: ScrubDial, Slider (RangeRow), Stepper, ValueField, ColorWheel.
 */

export interface Range {
  min: number;
  max: number;
  step: number;
}

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** How many decimals a step needs (0.05 → 2, 1 → 0). */
export function decimalsOf(step: number): number {
  const text = String(step);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

/** The value clamped into the range and rounded to the step's precision (not to the grid, so a fine drag can stop between steps). */
export function settle(v: number, r: Range, fine = false): number {
  const digits = decimalsOf(r.step) + (fine ? 1 : 0);
  return Number(clamp(v, r.min, r.max).toFixed(digits));
}

/** The value snapped to the step grid and clamped. */
export function snapToStep(v: number, r: Range): number {
  return settle(Math.round(v / r.step) * r.step, r);
}

export interface KeyMods {
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * The value a key gives, or null when the key is not the control's: the arrows move one step (Shift ten), PageUp and
 * PageDown a tenth of the range, Home goes back to the rest value and End is left to the page.
 */
export function keyValue(key: string, mods: KeyMods, r: Range, value: number, rest: number): number | null {
  const dir = key === 'ArrowUp' || key === 'ArrowRight' ? 1 : key === 'ArrowDown' || key === 'ArrowLeft' ? -1 : 0;
  if (dir !== 0) return snapToStep(value + dir * r.step * (mods.shiftKey ? 10 : 1), r);
  if (key === 'PageUp' || key === 'PageDown') return snapToStep(value + (key === 'PageUp' ? 1 : -1) * Math.max(r.step, (r.max - r.min) / 10), r);
  if (key === 'Home') return rest;
  return null;
}

/** The speed of a drag: a tenth with Shift or Alt held (fine adjust). */
export const dragScale = (mods: KeyMods): number => (mods.shiftKey || mods.altKey ? 0.1 : 1);

/**
 * The soft detent at rest: within `window` (in value units) of rest the value holds at rest, so a drag across zero
 * clicks into place and a little further breaks free.
 */
export function detent(v: number, rest: number, window: number): { value: number; snapped: boolean } {
  return Math.abs(v - rest) <= window ? { value: rest, snapped: true } : { value: v, snapped: false };
}

/** The 1-2-5 number at or above x (0.37 → 0.5, 3 → 5, 12 → 20). */
export function niceStep(x: number): number {
  if (!(x > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

export interface RulerTicks {
  /** Value units between two minor ticks. */
  minor: number;
  /** Value units between two major ticks (every fifth minor tick). */
  major: number;
  /** Pixels per value unit along the ruler. */
  pxPerUnit: number;
}

/**
 * The ruler of a scrub dial: the whole range is about `spanFactor` viewports long (so a full sweep takes a long, calm
 * drag and a small one is precise), with a minor tick at least 9 px apart.
 */
export function rulerTicks(r: Range, viewport: number, spanFactor = 2.4): RulerTicks {
  const span = Math.max(1e-9, r.max - r.min);
  const pxPerUnit = (Math.max(120, viewport) * spanFactor) / span;
  const minor = Math.max(r.step, niceStep(9 / pxPerUnit));
  return { minor, major: minor * 5, pxPerUnit };
}

/** A typed value: accepts −, - and + signs, a comma or a point, and a trailing unit (°, %, K); null when it is not a number. */
export function parseTyped(text: string): number | null {
  const cleaned = text.trim().replace(/[−–]/g, '-').replace(',', '.').replace(/[°%k\s]+$/i, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const v = Number(cleaned);
  return Number.isFinite(v) ? v : null;
}

/** Where a value sits along a range, 0 to 1. */
export const fraction = (v: number, r: Pick<Range, 'min' | 'max'>): number => (r.max > r.min ? (clamp(v, r.min, r.max) - r.min) / (r.max - r.min) : 0);

/** How a value reads: the control's own format, else signed ("+8", "−56", "0"). */
export const formatValue = (def: { format?: ((v: number) => string) | undefined }, v: number): string => def.format?.(v) ?? (Math.abs(v) < 1e-9 ? '0' : `${v > 0 ? '+' : '−'}${Math.abs(v)}`);

/** How far a value has moved from rest, −1 to 1, each side of rest scaled to its own end (the phone's value rings). */
export function ringShare(r: Pick<Range, 'min' | 'max'> & { rest?: number | undefined }, v: number): number {
  const rest = r.rest ?? 0;
  if (v >= rest) return r.max > rest ? clamp((v - rest) / (r.max - rest), 0, 1) : 0;
  return rest > r.min ? -clamp((rest - v) / (rest - r.min), 0, 1) : 0;
}
