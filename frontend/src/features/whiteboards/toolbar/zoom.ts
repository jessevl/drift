/**
 * @file zoom.ts
 * @description Zoom helper for the toolbar: the scroll offsets that keep the middle of the view still while the zoom changes.
 * Used by: the view group.
 */

interface View {
  zoom: number;
  scrollX: number;
  scrollY: number;
  width: number;
  height: number;
}

/** Excalidraw scrolls in scene units (screen divided by zoom), so keeping the centre means shifting by half the view in both zooms. */
export function zoomAroundCenter(view: View, zoom: number): { zoom: number; scrollX: number; scrollY: number } {
  const shift = (size: number) => (size / 2) * (1 / zoom - 1 / view.zoom);
  return { zoom, scrollX: view.scrollX + shift(view.width), scrollY: view.scrollY + shift(view.height) };
}
