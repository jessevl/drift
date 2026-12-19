/**
 * @file showField.ts
 * @description Opens a field (or the new-field form) in the base's side panel, and the panel itself when it is closed, the way expanding a record does.
 * Used by: the base view (the field menu, a double click on a header, "+ Field"), the toolbar's Fields list and the panel's own field list.
 */
import { useBaseRecordStore, type OpenField } from '@/stores/baseRecordStore';
import { useNavigationStore } from '@/stores/navigationStore';

export function showField(field: OpenField): void {
  useBaseRecordStore.getState().openField(field);
  useNavigationStore.getState().setSidePanelOpen(true);
}
