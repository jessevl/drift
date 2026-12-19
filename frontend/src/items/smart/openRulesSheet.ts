/**
 * @file openRulesSheet.ts
 * @description Opens a smart folder's rules as a sheet in the side panel: selects the folder so the panel shows it, opens the panel and asks for the sheet. "Edit rules" in the folder's view and in its menu both end here; the full editor stays one click away inside the sheet.
 * Used by: the smart folder view, the item commands.
 */
import type { Item } from '@/items/types';
import { useNavigationStore } from '@/stores/navigationStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { useSmartUiStore } from '@/stores/smartUiStore';

export function openRulesSheet(item: Item): void {
  useSelectionStore.getState().select({ type: item.type, id: item.id });
  useSmartUiStore.getState().openSheet(item.id);
  useNavigationStore.getState().setSidePanelOpen(true);
}
