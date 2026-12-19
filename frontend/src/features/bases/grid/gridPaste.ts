/**
 * @file gridPaste.ts
 * @description A paste into the grid from start to toast: option names the select fields do not have yet are offered for creation first (with a confirmation), then the cells are written and the lines past the last row become new rows, all as one batch and one undo step. The toast says what did not fit, and that a one-line text field joined the lines of a multi-line text (only Long text keeps them).
 * Used by: the grid.
 */
import { toastError, toastSuccess } from '@frameer/components';
import { useConfirmStore } from '@frameer/stores/confirmStore';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { missingPasteOptions, pasteTsv } from './clipboard';
import { rangeOf, type Selection } from './selection';
import type { RowActions } from './useRowActions';

export interface PasteContext {
  sel: Selection;
  rows: BaseRow[];
  fields: FieldDef[];
  byId: Map<string, BaseRow>;
  actions: RowActions;
  /** Adds option names to fields and returns the fields as they are now. */
  createOptions: (missing: Map<string, string[]>) => Record<string, FieldDef>;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The toast after a paste. */
export function pasteMessage(result: { written: number; skipped: number; joinedLines: number; newRows: unknown[] }): { error: boolean; text: string } {
  const parts: string[] = [];
  if (result.skipped > 0) parts.push(`${plural(result.skipped, 'pasted value', 'pasted values')} did not fit ${result.skipped === 1 ? 'its field and was' : 'their fields and were'} skipped`);
  else parts.push(`Pasted ${plural(result.written, 'cell', 'cells')}${result.newRows.length > 0 ? `, adding ${plural(result.newRows.length, 'row', 'rows')}` : ''}`);
  if (result.joinedLines > 0) parts.push(`${plural(result.joinedLines, 'text', 'texts')} with several lines went into a one-line Text field and ${result.joinedLines === 1 ? 'was' : 'were'} joined; only Long text keeps line breaks`);
  return { error: result.skipped > 0, text: parts.join('. ') };
}

function write(text: string, ctx: PasteContext, fields: FieldDef[]): void {
  const range = rangeOf(ctx.sel);
  const result = pasteTsv(text, ctx.rows, fields, { row: range.top, col: range.left }, range);
  ctx.actions.setCells(result.changes, ctx.byId, 'Paste', result.newRows);
  const message = pasteMessage(result);
  if (message.error) toastError(message.text);
  else toastSuccess(message.text);
}

/** Pastes TSV at the selection, asking first to create the option names that are missing. */
export function pasteIntoGrid(text: string, ctx: PasteContext): void {
  const range = rangeOf(ctx.sel);
  const missing = missingPasteOptions(text, ctx.fields, { row: range.top, col: range.left }, range);
  if (missing.size === 0) {
    write(text, ctx, ctx.fields);
    return;
  }
  const names = [...missing.entries()].map(([id, list]) => `${ctx.fields.find((f) => f.id === id)?.name ?? 'Field'}: ${list.join(', ')}`);
  const count = [...missing.values()].reduce((n, list) => n + list.length, 0);
  useConfirmStore.getState().requestConfirm({
    title: count === 1 ? 'Create a new option?' : `Create ${count} new options?`,
    message: `The pasted text names ${count === 1 ? 'an option' : 'options'} the field does not have yet. ${names.join('; ')}.`,
    detail: 'Create them and paste, or cancel to leave the cells as they are.',
    confirmLabel: 'Create and paste',
    onConfirm: () => {
      const updated = ctx.createOptions(missing);
      write(text, ctx, ctx.fields.map((f) => updated[f.id] ?? f));
    },
  });
}
