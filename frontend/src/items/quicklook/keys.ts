/**
 * @file keys.ts
 * @description Which keystrokes inside Quick Look belong to the control the user is working in, and what the zoom keys do. Space must close Quick Look (as it opens it) yet stay a space in a text field, a code editor or a page editor, and keep pressing the button it is on. A photo zooms in real pixels: + and − step through fit, 25, 50, 100, 200, 400 and 800 %, 0 fits, 1 shows 100 % and Z switches between fit and 100 %; a PDF or comic steps by a quarter of fit and 0 fits.
 * Used by: QuickLook.
 */
import { oneToOne, stepZoom, toggleZoom } from '@/items/preview/trueZoom';
import { clampZoom, ZOOM_STEP } from '@/items/preview/zoom';

/** A field, editor or media player: arrows, +/- and Space are its own. */
export function ownsKey(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target instanceof HTMLMediaElement) return true;
  // CodeMirror and the page editor are contenteditable; a textbox role covers custom fields.
  return target.isContentEditable || target.closest('[contenteditable="true"], [role="textbox"]') !== null;
}

/** Space closes Quick Look unless the focus is in something that uses it: a field, an editor, or a button or link that Space activates. */
export function spaceClosesQuickLook(target: EventTarget | null): boolean {
  if (ownsKey(target)) return false;
  return !(target instanceof HTMLElement && target.closest('button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"]') !== null);
}

/**
 * The zoom (relative to fit) a key asks for, or null when the key is not a zoom key here. `fitScale` is the photo's true
 * scale at fit (trueZoom.ts), or null for a viewer that zooms relative to fit only.
 */
export function zoomForKey(key: string, zoom: number, fitScale: number | null): number | null {
  if (key === '0') return 1;
  if (fitScale === null) {
    if (key === '+' || key === '=') return clampZoom(zoom + ZOOM_STEP);
    return key === '-' ? clampZoom(zoom - ZOOM_STEP) : null;
  }
  if (key === '+' || key === '=') return stepZoom(zoom, fitScale, 1);
  if (key === '-') return stepZoom(zoom, fitScale, -1);
  if (key === '1') return oneToOne(fitScale);
  if (key === 'z' || key === 'Z') return toggleZoom(zoom, fitScale);
  return null;
}
