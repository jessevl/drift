/**
 * @file rowMenu.tsx
 * @description The context menu of a base row, in the shared grammar: a quick row (Open, Copy, Duplicate, Sub-row), then "Create task…" and moving a sub-row out, and Delete record last. Pure: it takes what the grid knows and returns entries, so it is tested without the grid.
 * Used by: the grid (right click or long press on a row).
 */
import { Copy, CopyPlus, CornerDownRight, Maximize2, SquareCheck, Trash2, Undo2 } from '@/items/icons/lucide';
import { cellText } from '@/items/bases/format';
import { cellOf } from '@/items/bases/evaluate';
import type { BaseRow, CellValue, FieldDef } from '@/items/bases/types';
import type { MenuEntry } from '@/items/ui/MenuList';
import type { RowActions } from './useRowActions';

/** Fields whose values the server computes; a copy of a row leaves them out. */
const COMPUTED = new Set(['formula', 'lookup', 'rollup', 'autoNumber', 'createdTime', 'lastEditedTime', 'createdBy', 'lastEditedBy']);

export interface RowMenuContext {
  rows: readonly BaseRow[];
  fields: readonly FieldDef[];
  actions: RowActions;
  readOnly: boolean;
  onExpand: (rowId: string) => void;
  /** The row's place in a parent-child tree, when the view shows one. */
  tree?: { depth: number; onAddChild: (rowId: string) => void; onOutdent: (rowId: string) => void };
  /** Writes text to the clipboard. */
  copyText: (text: string) => void;
  /** Opens the record with its "Create task" form. */
  onCreateTask?: (rowId: string) => void;
}

const icon = (Icon: typeof Copy) => <Icon className="h-4 w-4" strokeWidth={1.7} />;

/** The entries for the given rows (one, or a selection). */
export function rowMenuEntries(rows: readonly BaseRow[], ctx: RowMenuContext): MenuEntry[] {
  const first = rows[0];
  if (!first) return [];
  const one = rows.length === 1 ? first : null;
  const plural = rows.length === 1 ? 'record' : `${rows.length} records`;
  const text = rows.map((row) => ctx.fields.map((field) => cellText(field, cellOf(row, field) ?? null)).join('\t')).join('\n');
  const entries: MenuEntry[] = [];

  if (one) entries.push({ id: 'open', label: 'Open', icon: icon(Maximize2), quick: true, onSelect: () => ctx.onExpand(one.id) });
  entries.push({ id: 'copy', label: 'Copy', icon: icon(Copy), quick: true, onSelect: () => ctx.copyText(text) });
  if (!ctx.readOnly) {
    entries.push({
      id: 'duplicate',
      label: 'Duplicate',
      icon: icon(CopyPlus),
      quick: true,
      onSelect: () => {
        for (const row of rows) {
          const cells: Record<string, CellValue> = {};
          for (const field of ctx.fields) {
            const value = row.data[field.id];
            if (!COMPUTED.has(field.type) && value !== undefined && value !== null) cells[field.id] = value;
          }
          void ctx.actions.addRow(cells);
        }
      },
    });
    if (one && ctx.tree) entries.push({ id: 'sub-row', label: 'Sub-row', icon: icon(CornerDownRight), quick: true, onSelect: () => ctx.tree?.onAddChild(one.id) });
    if (one && ctx.onCreateTask) entries.push({ id: 'task', label: 'Create task…', icon: icon(SquareCheck), onSelect: () => ctx.onCreateTask?.(one.id) });
    if (one && ctx.tree && ctx.tree.depth > 0) entries.push({ id: 'outdent', label: 'Move to the top level', icon: icon(Undo2), onSelect: () => ctx.tree?.onOutdent(one.id) });
    entries.push({ id: 'delete', label: `Delete ${plural}`, icon: icon(Trash2), danger: true, divider: entries.some((e) => !e.quick), hint: 'Del', onSelect: () => ctx.actions.deleteRows(rows.map((row) => row.id)) });
  }
  return entries;
}
