/**
 * @file editable.ts
 * @description Which cells open an editor, and the rule of Enter in the grid.
 * Used by: the grid.
 *
 * Enter on a selected cell opens its editor when the field takes edits: a text field for typed types, the date field,
 * the option picker (select, multi-select, status), the member picker, the record picker (relation) and the link menu
 * (page, item). On any other cell (checkbox, attachment, computed fields, read-only fields) Enter moves down, and
 * Shift+Enter up. In an editor Enter commits and moves down (Shift+Enter up; in long text Shift+Enter is a new line),
 * Tab commits and moves right, and Escape cancels. F2 opens the editor too; typing a character opens it with that
 * character, except where the editor is a menu.
 */
import type { FieldDef } from '@/items/bases/types';

const EDITABLE = new Set(['text', 'longText', 'number', 'url', 'email', 'phone', 'date', 'rating', 'progress', 'select', 'status', 'multiSelect', 'member', 'page', 'item', 'relation']);

/** Whether a field's cells open an editor on Enter, F2 or a double click. */
export function isEditable(field: FieldDef): boolean {
  if (field.readOnly) return false;
  // A reverse relation lists the rows that link here: it is computed, not typed.
  if (field.type === 'relation') return typeof field.config.reverseOf !== 'string' || field.config.reverseOf === '';
  return EDITABLE.has(field.type);
}

/** Whether typing a character starts an editor: not for the cells whose editor is a menu. */
export function isTypable(field: FieldDef): boolean {
  return isEditable(field) && field.type !== 'page' && field.type !== 'item' && field.type !== 'relation' && field.type !== 'member';
}
