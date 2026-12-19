/**
 * @file stageScroll.ts
 * @description The two top insets a stage view adds its own padding to. The marker, the plain inset and `scrollStageToTop` come from Frameer (`@frameer/shell/stageScroll`); these are the same inset with a Drift view's own top padding on top (Tailwind needs the whole class written out).
 * `--stage-pin` is the live bottom edge of the floating chrome (the phone header while its large title collapses; the docked bar on a desktop, where it is simply `--stage-top`). A header that pins under the chrome uses it, so no row shows between the two:
 * - `STAGE_STICKY`: `position: sticky` inside a scroll container that pads its top by `--stage-top` (sticky offsets count from the padding edge, so the padding is taken off).
 * - `STAGE_PIN_TOP`: `top` of an absolutely positioned header that sits in a parent that does not scroll (Photos' day header).
 * Used by: the task panel, the drive's lists, pages and the other stage views that pad their own scroll container.
 */

export const STAGE_SCROLL_PT6 = 'pt-[calc(var(--stage-top)+1.5rem)] [scroll-padding-top:var(--stage-top)]';
export const STAGE_SCROLL_PT18 = 'pt-[calc(var(--stage-top)+18px)] [scroll-padding-top:var(--stage-top)]';

export const STAGE_STICKY = 'sticky top-[calc(var(--stage-pin,var(--stage-top))-var(--stage-top))]';
export const STAGE_PIN_TOP = 'top-[var(--stage-pin,var(--stage-top))]';
