/**
 * @file editedByLine.ts
 * @description The "edited by" meta line ("Mila · 12 minutes ago") and the person it names: the server's `lastEditedBy`, then `updatedBy` for items from before the field existed, then the creator (starter content has no editor of its own).
 *
 * Used by: EditedBy, the Drive table's people column, the preview pane.
 */
import { relativeTime } from '@/lib/format';
import type { Item } from '../types';

/** The user who last changed the item's content or name, the creator when no editor is recorded, or '' when nobody is. */
export function editorOf(item: Pick<Item, 'lastEditedBy' | 'updatedBy'> & { createdBy?: string }): string {
  return item.lastEditedBy || item.updatedBy || item.createdBy || '';
}

/** "Mila · 12 minutes ago"; just the time when the name is unknown, nothing when the time is. */
export function editedByLine(name: string, time: string, now: number = Date.now()): string {
  const when = relativeTime(time, now);
  if (when === '') return '';
  return name === '' || name === 'Someone' ? when : `${name} · ${when}`;
}
