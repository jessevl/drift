/**
 * @file cssPreview.ts
 * @description The instant stand-in for a slider drag: a CSS filter that turns the picture on screen (the last render) into what the new recipe will look like, roughly, for the values that move the whole picture (exposure, contrast, saturation and vibrance). It paints with the very next frame, so the first visible change of a drag does not wait for the GL render (800 ms on a software GL); the render replaces it and the filter is cleared.
 * Used by: usePreview.
 */
import type { Recipe } from './engine/recipe';

const round = (n: number) => Math.round(n * 1000) / 1000;

/** A CSS `filter` value that carries the picture drawn for `shown` towards `next`, or '' when nothing the filter can show has moved. */
export function cssPreviewFilter(shown: Recipe, next: Recipe): string {
  const parts: string[] = [];
  const dExposure = next.light.exposure - shown.light.exposure;
  if (Math.abs(dExposure) > 0.005) parts.push(`brightness(${round(2 ** dExposure)})`);
  const dContrast = next.light.contrast - shown.light.contrast;
  if (Math.abs(dContrast) > 0.5) parts.push(`contrast(${round(Math.max(0.2, 1 + dContrast / 125))})`);
  const dColor = next.color.saturation - shown.color.saturation + (next.color.vibrance - shown.color.vibrance) / 2;
  if (Math.abs(dColor) > 0.5) parts.push(`saturate(${round(Math.max(0, 1 + dColor / 100))})`);
  return parts.join(' ');
}
