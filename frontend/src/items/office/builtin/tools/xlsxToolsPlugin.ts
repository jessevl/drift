/**
 * @file xlsxToolsPlugin.ts
 * @description The spreadsheet tools the editor's command store lacks, as a small editor plugin whose commands the tool row runs like the editor's own: "No fill" (the fill colour command only sets colours; this clears the fill of the selected cells through a version-checked edit batch, one undo step) and "Select all" (the whole sheet, through the plugin's navigation, as Ctrl/Cmd+A in the grid; the store has no select command).
 * Used by: XlsxPane (registers it), XlsxTools (runs its commands).
 */
import { defineXlsxPlugin, type XlsxPlugin, type XlsxPluginCommandResult, type XlsxPluginContext, type XlsxPluginGrant } from '@betteroffice/xlsx-react';

export const TOOLS_PLUGIN_ID = 'drift-tools';

/** The plugin writes edit batches. */
export const TOOLS_PLUGIN_GRANT: XlsxPluginGrant = { document: 'write', editBatches: true };

/** The command id the store runs: `plugin:drift-tools/noFill`. */
export const NO_FILL = `plugin:${TOOLS_PLUGIN_ID}/noFill` as const;
export const SELECT_ALL = `plugin:${TOOLS_PLUGIN_ID}/selectAll` as const;

/** The last row and column of a sheet (Excel's limits, zero-based). */
const LAST_ROW = 1048575;
const LAST_COL = 16383;

type State = Record<string, never>;
type Context = XlsxPluginContext<State>;

const refuse = (message: string): XlsxPluginCommandResult => ({ ok: false, failure: { code: 'command-failed', message } });

/** Clears the fill of the selected cells. */
async function clearFill(context: Context): Promise<XlsxPluginCommandResult> {
  const selection = context.snapshot.selection;
  const cells = selection?.cells;
  if (!selection || !cells) return refuse('Select cells first.');
  if (!context.edits) return refuse('Editing is not allowed here.');
  const range = cells.range ?? {
    top: Math.min(cells.anchor.row, cells.focus.row),
    bottom: Math.max(cells.anchor.row, cells.focus.row),
    left: Math.min(cells.anchor.col, cells.focus.col),
    right: Math.max(cells.anchor.col, cells.focus.col),
  };
  const target = { sheetId: selection.sheetId, range: { kind: 'rowCol' as const, start: { row: range.top, col: range.left }, end: { row: range.bottom, col: range.right } } };
  const result = await context.edits.applyEdits({ expectVersion: context.snapshot.version, steps: [{ op: 'patchStyle', target, patch: { clear: ['fillColor'] } }] });
  return result.ok ? { ok: true, status: 'executed' } : refuse(result.failure.message);
}

/** Selects the whole open sheet, keeping the focus in the grid. */
async function selectAll(context: Context): Promise<XlsxPluginCommandResult> {
  const sheetId = context.snapshot.selection?.sheetId;
  if (!sheetId) return refuse('Open a sheet first.');
  const selection = { anchor: { row: 0, col: 0 }, focus: { row: LAST_ROW, col: LAST_COL } };
  const result = await context.navigation.selectCells({ sheetId, selection }, { expectVersion: context.snapshot.version, focus: true });
  return result.ok ? { ok: true, status: 'executed' } : refuse(result.failure.message);
}

export function createToolsPlugin(): XlsxPlugin {
  return defineXlsxPlugin<State>({
    id: TOOLS_PLUGIN_ID,
    createState: () => ({}),
    commands: [
      {
        id: 'noFill',
        label: 'No fill',
        mutatesDocument: true,
        getState: (context) => (context.snapshot.selection?.cells && !context.snapshot.readOnly ? { enabled: true } : { enabled: false, disabledReason: { code: 'cell-selection-required', message: 'Select cells first.' } }),
        execute: clearFill,
      },
      {
        id: 'selectAll',
        label: 'Select all',
        mutatesDocument: false,
        getState: (context) => (context.snapshot.selection ? { enabled: true } : { enabled: false, disabledReason: { code: 'cell-selection-required', message: 'Open a sheet first.' } }),
        execute: selectAll,
      },
    ],
  });
}
