/**
 * @file trueZoom.ts
 * @description A photo's zoom in real pixels. 100 % shows one pixel of the original on one physical screen pixel (CSS pixels × devicePixelRatio), as Lightroom and Photos count it, so on a 2× screen a 4000 px wide photo is 2000 CSS px wide at 100 %. The original's size comes from the file's metadata, not from the picture on screen, which may be a smaller rendition (the server's `l` variant of a HEIC or raw), so 100 % means the same thing whichever rendition is shown.
 *
 * Gestures, pan and the transform keep working in zoom relative to fit (1 is the fitted view, see panZoom.ts); this module converts. The fitted view's true scale (`fitScale`) is how many screen pixels one original pixel takes at fit; a fit-relative zoom z shows the photo at z × fitScale. The zoom runs from fit (or 100 %, for a picture so small that fit is larger) to 800 % (or fit, if larger); the buttons and keys step through fit and 25, 50, 100, 200, 400 and 800 %.
 * Used by: ImageViewer (limits, double click), ViewerPill's ZoomControl (steps, label) and Quick Look's keys.
 */
import type { Size } from './panZoom';
import type { ZoomLimits } from './zoom';

/** The stops the buttons and + and − walk through, in true scale (1 is 100 %); fit is always a stop too. */
export const TRUE_STOPS: readonly number[] = [0.25, 0.5, 1, 2, 4, 8];
/** The largest true scale: 800 %, eight screen pixels for each pixel of the original. */
export const MAX_TRUE_ZOOM = 8;
/** A stop this close to fit (5 %) is left out of the steps, so a step always visibly changes the picture. */
const NEAR = 1.05;

/** The original's pixel size from a file's `meta` (the thumbnail job writes the upright size), or null when unknown. */
export function originalSize(meta: unknown): Size | null {
  if (typeof meta !== 'object' || meta === null) return null;
  const { width, height } = meta as { width?: unknown; height?: unknown };
  return typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0 ? { width, height } : null;
}

/** The true scale of the fitted view: screen pixels per original pixel, or null while a size is unknown. */
export function fitScaleOf(fitCssWidth: number, pixelRatio: number, originalWidth: number): number | null {
  if (!(fitCssWidth > 0) || !(pixelRatio > 0) || !(originalWidth > 0)) return null;
  return (fitCssWidth * pixelRatio) / originalWidth;
}

/** The zoom range relative to fit: from fit (or 100 % when fit is larger) to 800 % (or fit when that is larger). */
export function trueLimits(fitScale: number): ZoomLimits {
  return { min: Math.min(1, 1 / fitScale), max: Math.max(1, MAX_TRUE_ZOOM / fitScale) };
}

/** The fit-relative zoom that shows the original 1:1 (100 %). */
export const oneToOne = (fitScale: number): number => 1 / fitScale;

/** Whether a zoom is the fitted view (within rounding). */
export const isFit = (zoom: number): boolean => Math.abs(zoom - 1) < 1e-3;

/** Whether a zoom shows the original at 100 % (within rounding). */
export const isOneToOne = (zoom: number, fitScale: number): boolean => Math.abs(zoom * fitScale - 1) < 1e-3;

/** The stops in true scale for this fit, ascending: fit, and the standard stops inside the range that are not too close to fit. */
function stops(fitScale: number): number[] {
  const low = Math.min(fitScale, 1);
  const high = Math.max(fitScale, MAX_TRUE_ZOOM);
  const standard = TRUE_STOPS.filter((s) => s >= low && s <= high && Math.max(s / fitScale, fitScale / s) >= NEAR);
  return [fitScale, ...standard].sort((a, b) => a - b);
}

/** The next stop up (+1) or down (−1) from a fit-relative zoom, as a fit-relative zoom; the end of the range stays put. */
export function stepZoom(zoom: number, fitScale: number, direction: 1 | -1): number {
  const now = zoom * fitScale;
  const list = stops(fitScale);
  const next = direction > 0 ? list.find((s) => s > now * 1.001) : [...list].reverse().find((s) => s < now / 1.001);
  const limits = trueLimits(fitScale);
  return next === undefined ? (direction > 0 ? limits.max : limits.min) : next / fitScale;
}

/**
 * What a double click, a double tap or Z goes to: from fit to 100 % (or to 200 % when 100 % is about fit, so it still
 * zooms), from anywhere else back to fit.
 */
export function toggleZoom(zoom: number, fitScale: number): number {
  if (!isFit(zoom)) return 1;
  return Math.abs(Math.log(fitScale)) >= Math.log(NEAR) ? oneToOne(fitScale) : 2 / fitScale;
}

/** The percentage a true scale reads as: whole numbers, one decimal below 10 % (a 100 MP photo on a phone fits at about 4 %). */
export function percentLabel(trueScale: number): string {
  const percent = trueScale * 100;
  return `${percent < 10 ? Math.max(0.1, Math.round(percent * 10) / 10) : Math.round(percent)}%`;
}
