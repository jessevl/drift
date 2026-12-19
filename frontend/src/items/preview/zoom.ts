/**
 * @file zoom.ts
 * @description The zoom range shared by the viewers and the Quick Look tools, relative to "fit" (1 is the picture or page fitted to the space): the keyboard and the buttons of PDFs, comics and the photo editor step by a quarter. A photo in Quick Look sets its own limits from its true scale (trueZoom.ts).
 * Used by: ImageViewer, PdfPagesViewer, ComicViewer, QuickLook, the photo editor, panZoom and usePanZoom.
 */
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;
export const ZOOM_STEP = 0.25;

/** The smallest and largest zoom, relative to fit. */
export interface ZoomLimits {
  min: number;
  max: number;
}

/** From fit to 8× fit: PDFs, comics and the photo editor. */
export const FIT_LIMITS: ZoomLimits = { min: MIN_ZOOM, max: MAX_ZOOM };

export const clampZoom = (value: number, limits: ZoomLimits = FIT_LIMITS): number => Math.min(limits.max, Math.max(limits.min, value));
