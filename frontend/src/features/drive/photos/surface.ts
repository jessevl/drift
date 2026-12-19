/**
 * @file surface.ts
 * @description The one material of Photos' floating surfaces (the sticky day header, the selection pill, the map's bottom sheet and zoom buttons): the docked bar's own fill (`--bar`), blur and edge, so a header that scrolls with the content and a bar that floats over it look like the same glass. Quick Look's near-black ground, edit mode and modal scrims are the exceptions.
 * Used by: StickyDay, CellSheet, MapPage, PhotosView (selection pill).
 */
export const BAR_MATERIAL = 'float-surface border border-[var(--line)] bg-[var(--bar)] backdrop-blur-xl backdrop-saturate-150';
