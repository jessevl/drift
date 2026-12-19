/**
 * @file findText.ts
 * @description Find in board: which elements hold the text being searched for. Text bound to a shape is reported as the shape, so the match can be selected and shown as one thing. Pure.
 * Used by: the right group's Find popover.
 */
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';

/** The ids of the elements whose text contains `query` (case-insensitive), in drawing order, without duplicates. */
export function findText(elements: readonly ExcalidrawElement[], query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [];
  const found: string[] = [];
  for (const element of elements) {
    if (element.isDeleted || element.type !== 'text') continue;
    if (!element.text.toLowerCase().includes(needle)) continue;
    const id = element.containerId ?? element.id;
    if (!found.includes(id)) found.push(id);
  }
  return found;
}
