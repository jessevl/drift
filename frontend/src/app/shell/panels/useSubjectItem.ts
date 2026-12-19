/**
 * @file useSubjectItem.ts
 * @description The item the side panel is about: the one open at `/i/<id>`, else the first selected item. Files are usually only listed, not synced, so the drive's listings are searched when the synced store lacks the item (see useItemById).
 * Used by: the Info, Activity and Versions tabs.
 */
import { useLocation } from '@tanstack/react-router';
import { useItemById } from '@/items/useItemById';
import type { Item } from '@/items/types';
import { useSelectionStore } from '@/stores/selectionStore';
import { itemIdOfPath } from '../views';

/** The id the panel is about. The item open at `/i/<id>` always wins, so a selection left over from a listing never shows there. */
export function subjectIdFor(pathname: string, selectedId: string | null): string | null {
  return itemIdOfPath(pathname) ?? selectedId;
}

export function useSubjectItem(): Item | undefined {
  const { pathname } = useLocation();
  const selectedId = useSelectionStore((s) => Object.values(s.selected)[0]?.id ?? null);
  return useItemById(subjectIdFor(pathname, selectedId));
}
