/**
 * @file baseRecord.ts
 * @description Selectors of the base record store: the id of the field open in the side panel, which the grid header marks as the current column.
 * Used by: the grid header.
 */
import type { OpenField } from '../baseRecordStore';

/** The id of the existing field open in the panel, or null (no field, or the form of a new one). */
export function selectOpenFieldId(state: { field: OpenField | null }): string | null {
  return state.field?.kind === 'field' ? state.field.id : null;
}
