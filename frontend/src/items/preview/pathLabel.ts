/**
 * @file pathLabel.ts
 * @description Turns an item's path of ancestor ids into names ("Drive / Kitchen") for the preview pane.
 * Used by: ItemPreviewPane.
 */

/** The folders an item sits in, as names ("Drive / Kitchen"); ancestors this device does not know are skipped. */
export function pathLabel(path: string, lookup: (id: string) => string | undefined): string {
  const names = path
    .split('/')
    .filter(Boolean)
    .map(lookup)
    .filter((name): name is string => name !== undefined);
  return ['Drive', ...names].join(' / ');
}
