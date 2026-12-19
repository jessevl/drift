/**
 * @file EditedBy.tsx
 * @description The "edited by" meta line of an item: "Mila · 12 minutes ago". The name comes from the workspace's people; an unknown editor leaves just the time.
 *
 * Used by: the preview pane, the palette's preview.
 */
import { selectPersonName, usePeopleStore } from '@/stores/peopleStore';
import type { Item } from '../types';
import { editedByLine, editorOf } from './editedByLine';

export function EditedBy({ item }: { item: Pick<Item, 'lastEditedBy' | 'updatedBy' | 'updated'> }) {
  const name = usePeopleStore(selectPersonName(editorOf(item)));
  return <>{editedByLine(name, item.updated)}</>;
}
