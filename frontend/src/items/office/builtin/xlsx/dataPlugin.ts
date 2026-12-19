/**
 * @file dataPlugin.ts
 * @description The spreadsheet commands BetterOffice 0.6 has no UI for, as an editor plugin: sort A to Z and Z to A, fill down and fill right. Each acts on the latest selection the editor reported, including one reported just after the key or click. They run through the plugin's version-checked edit batches (one undo step each), so undo, autosave and the change signal work as for typing.
 *
 * Sort orders the selected block, or the filled block around a single selected cell, by the active cell's column and keeps an all-text first row in place as a header. Fill copies the first row (column) of the selection over the rest; with a single row (column) selected it copies the one above (left of) it, like Excel's Ctrl+D and Ctrl+R.
 * It also reports what the status line says about the selected cells (selectionStats) whenever the selection settles or the document changes. Its reads run after pending input, so a read while a cell entry is open would write the half-typed entry (a formula becomes text, "'=SUM(") and close the cell under the typist: a single cell, which the status line says nothing about, is never read, and nothing is read while an entry is open (`isEntering`); the commit that ends the entry reports again.
 * Used by: XlsxPane.
 */
import { defineXlsxPlugin, type XlsxPlugin, type XlsxPluginCommand, type XlsxPluginCommandResult, type XlsxPluginContext, type XlsxPluginGrant, type XlsxPluginSelection } from '@betteroffice/xlsx-react';
import { selectionStats, STATS_MAX_CELLS } from './selectionStats';
import { currentRegion, fillCells, hasContent, looksLikeHeader, sortRows, type CellRect, type RangeCell, type SortDirection } from './rangeOps';

export const DATA_PLUGIN_ID = 'drift-data';

/** The plugin writes edit batches. */
export const DATA_PLUGIN_GRANT: XlsxPluginGrant = { document: 'write', editBatches: true };

/** How far a single cell's block is looked for at first; it doubles while the block runs on. */
const FIRST_LOOK = { up: 200, down: 1000, side: 26 };
const MAX_ROWS = 100_000;
const MAX_COLS = 1_000;

type State = Record<string, never>;
type Context = XlsxPluginContext<State>;
type Notify = (message: string) => void;
interface Latest {
  generation: string;
  selection: XlsxPluginSelection | undefined;
  /** Commands waiting for the next selection change; they get it with the time it arrived. */
  waiting: ((selection: XlsxPluginSelection, at: number) => void)[];
}

/** How long after a command starts a selection change still counts as one already under way; the editor reports one 10 to 20 ms after showing it. */
const EVENT_LAG_MS = 30;

const done: XlsxPluginCommandResult = { ok: true, status: 'executed' };
const refuse = (code: string, message: string): XlsxPluginCommandResult => ({ ok: false, failure: { code, message } });

/**
 * The selection a command acts on. The context's snapshot follows the selection only once it settles (about 350 ms), so a
 * quick Ctrl+D after a shift-click would see the one before. The `selection-change` events are prompt but can trail the
 * key by a few milliseconds: a change arriving within 30 ms of the command (by the clock, however late the timer runs on a
 * busy machine) is the one under way and wins; anything later is the person's next action, and the selection held when
 * the command started stands.
 */
async function currentSelection(context: Context, latest: Latest): Promise<XlsxPluginSelection | undefined> {
  const start = performance.now();
  const atStart = latest.selection;
  const inFlight = await new Promise<XlsxPluginSelection | undefined>((resolve) => {
    const timer = setTimeout(() => resolve(undefined), EVENT_LAG_MS);
    latest.waiting.push((selection, at) => {
      clearTimeout(timer);
      resolve(at - start <= EVENT_LAG_MS ? selection : undefined);
    });
  });
  const selection = inFlight ?? atStart;
  return latest.generation === context.snapshot.generation && selection !== undefined ? selection : context.snapshot.selection;
}

/** The selected block, its sheet and its active cell. */
function selectedRect(selection: XlsxPluginSelection | undefined): (CellRect & { sheetId: string; focus: { row: number; col: number } }) | null {
  const cells = selection?.cells;
  if (!selection || !cells) return null;
  const range = cells.range ?? {
    top: Math.min(cells.anchor.row, cells.focus.row),
    bottom: Math.max(cells.anchor.row, cells.focus.row),
    left: Math.min(cells.anchor.col, cells.focus.col),
    right: Math.max(cells.anchor.col, cells.focus.col),
  };
  return { sheetId: selection.sheetId, top: range.top, bottom: range.bottom, left: range.left, right: range.right, focus: cells.focus };
}

async function readBlock(context: Context, sheetId: string, rect: CellRect): Promise<{ version: string; cells: RangeCell[][] } | { error: string }> {
  const result = await context.read.readCells({ ranges: [{ sheetId, range: { kind: 'rowCol', start: { row: rect.top, col: rect.left }, end: { row: rect.bottom, col: rect.right } } }] });
  if (!result.ok) return { error: result.failure.message };
  const cells = result.ranges[0]?.cells.map((row) => row.map((cell) => ({ value: cell.value, formula: cell.formula })));
  return cells ? { version: result.version, cells } : { error: 'The cells could not be read.' };
}

/** The filled block around one cell, read in growing windows until it stops short of every side read. */
async function regionAround(context: Context, sheetId: string, seed: { row: number; col: number }): Promise<CellRect | { error: string }> {
  let reach = { ...FIRST_LOOK };
  for (;;) {
    const window = { top: Math.max(0, seed.row - reach.up), bottom: seed.row + reach.down, left: Math.max(0, seed.col - reach.side), right: seed.col + reach.side };
    const block = await readBlock(context, sheetId, window);
    if ('error' in block) return block;
    const { rect, open } = currentRegion(block.cells, { row: seed.row - window.top, col: seed.col - window.left });
    const grow = (open.up && window.top > 0) || open.down || (open.left && window.left > 0) || open.right;
    const tooBig = window.bottom - window.top > MAX_ROWS || window.right - window.left > MAX_COLS;
    if (!grow || tooBig) return { top: rect.top + window.top, bottom: rect.bottom + window.top, left: rect.left + window.left, right: rect.right + window.left };
    reach = { up: reach.up * 2, down: reach.down * 2, side: reach.side * 2 };
  }
}

/** Writes `cells` over the block at `origin` as one batch: runs of values and runs of formulas, row by row (steps may not overlap). */
async function writeBlock(context: Context, sheetId: string, origin: { row: number; col: number }, cells: RangeCell[][], version: string): Promise<string | null> {
  if (!context.edits) return 'Editing is not allowed here.';
  const steps = [];
  for (const [r, row] of cells.entries()) {
    let start = 0;
    while (start < row.length) {
      const formula = row[start]?.formula != null;
      let end = start;
      while (end + 1 < row.length && (row[end + 1]?.formula != null) === formula) end += 1;
      const run = row.slice(start, end + 1);
      const target = { sheetId, range: { kind: 'rowCol' as const, start: { row: origin.row + r, col: origin.col + start }, end: { row: origin.row + r, col: origin.col + end } } };
      steps.push(formula ? { op: 'setFormulas' as const, target, formulas: [run.map((cell) => cell.formula ?? '')] } : { op: 'setCellValues' as const, target, values: [run.map((cell) => cell.value)] });
      start = end + 1;
    }
  }
  const result = await context.edits.applyEdits({ expectVersion: version, steps });
  return result.ok ? null : result.failure.message;
}

async function sortSelection(context: Context, latest: Latest, direction: SortDirection, notify: Notify): Promise<XlsxPluginCommandResult> {
  const selected = selectedRect(await currentSelection(context, latest));
  if (!selected) return refuse('cell-selection-required', 'Select the cells to sort.');
  const single = selected.top === selected.bottom && selected.left === selected.right;
  const rect = single ? await regionAround(context, selected.sheetId, selected.focus) : selected;
  if ('error' in rect) return notifyRefusal(notify, rect.error);
  const block = await readBlock(context, selected.sheetId, rect);
  if ('error' in block) return notifyRefusal(notify, block.error);
  if (!hasContent(block.cells)) return notifyRefusal(notify, 'There is nothing to sort here.');
  const header = looksLikeHeader(block.cells) ? 1 : 0;
  const body = block.cells.slice(header);
  if (body.length < 2) return notifyRefusal(notify, 'Select more than one row to sort.');
  const key = Math.min(Math.max(selected.focus.col, rect.left), rect.right) - rect.left;
  const failure = await writeBlock(context, selected.sheetId, { row: rect.top + header, col: rect.left }, sortRows(body, key, direction), block.version);
  return failure ? notifyRefusal(notify, failure) : done;
}

async function fillSelection(context: Context, latest: Latest, direction: 'down' | 'right', notify: Notify): Promise<XlsxPluginCommandResult> {
  const selected = selectedRect(await currentSelection(context, latest));
  if (!selected) return refuse('cell-selection-required', 'Select the cells to fill.');
  const rect = { ...selected };
  // One row (column) selected: copy the row above (column left of) it into it.
  if (direction === 'down' && rect.top === rect.bottom) rect.top -= 1;
  if (direction === 'right' && rect.left === rect.right) rect.left -= 1;
  if (rect.top < 0 || rect.left < 0) return notifyRefusal(notify, direction === 'down' ? 'There is no row above to fill from.' : 'There is no column to the left to fill from.');
  const block = await readBlock(context, selected.sheetId, rect);
  if ('error' in block) return notifyRefusal(notify, block.error);
  const filled = fillCells(block.cells, direction);
  // The source row (column) is unchanged: write only the cells it fills.
  const targets = direction === 'down' ? filled.slice(1) : filled.map((row) => row.slice(1));
  const origin = direction === 'down' ? { row: rect.top + 1, col: rect.left } : { row: rect.top, col: rect.left + 1 };
  const failure = await writeBlock(context, selected.sheetId, origin, targets, block.version);
  return failure ? notifyRefusal(notify, failure) : done;
}

function notifyRefusal(notify: Notify, message: string): XlsxPluginCommandResult {
  notify(message);
  return refuse('command-failed', message);
}

function command(id: string, label: string, run: (context: Context) => Promise<XlsxPluginCommandResult>, shortcuts?: readonly string[]): XlsxPluginCommand<State> {
  return {
    id,
    label,
    mutatesDocument: true,
    shortcuts,
    getState: (context) => (context.snapshot.selection?.cells ? { enabled: true } : { enabled: false, disabledReason: { code: 'cell-selection-required', message: 'Select cells first.' } }),
    execute: run,
  };
}

/** Reads the selected block and reports the status line's words for it (null for none). Only the newest request reports. */
async function reportStats(context: Context, selection: XlsxPluginSelection | undefined, report: (text: string | null) => void, isCurrent: () => boolean): Promise<void> {
  const rect = selectedRect(selection);
  const cells = rect ? (rect.bottom - rect.top + 1) * (rect.right - rect.left + 1) : 0;
  // One cell says nothing (selectionStats), so it is not read: typing happens there, and a read would commit the entry.
  if (!rect || cells < 2 || cells > STATS_MAX_CELLS) return void (isCurrent() && report(null));
  const block = await readBlock(context, rect.sheetId, rect);
  if (isCurrent()) report('error' in block ? null : selectionStats(block.cells));
}

/**
 * The plugin; `notify` shows why a command did nothing (a refused batch, nothing to sort), `onStats` gets the status line's
 * words for the selection, `isEntering` says whether a cell entry is open (nothing is read then).
 */
export function createDataPlugin(notify: Notify, onStats: (text: string | null) => void = () => undefined, isEntering: () => boolean = () => false): XlsxPlugin {
  const latest: Latest = { generation: '', selection: undefined, waiting: [] };
  let statsRequest = 0;
  const stats = (context: Context, selection: XlsxPluginSelection | undefined) => {
    if (isEntering()) return;
    const request = ++statsRequest;
    void reportStats(context, selection, onStats, () => request === statsRequest);
  };
  return defineXlsxPlugin<State>({
    id: DATA_PLUGIN_ID,
    createState: () => ({}),
    onEvent: (context, event) => {
      if (event.type === 'selection-settle') stats(context, event.selection);
      else if (event.type === 'document-change') stats(context, latest.selection ?? context.snapshot.selection);
      if (event.type === 'selection-change') {
        Object.assign(latest, { generation: event.generation, selection: event.selection });
        const at = performance.now();
        for (const wake of latest.waiting.splice(0)) wake(event.selection, at);
      } else if (event.type === 'load') Object.assign(latest, { generation: event.generation, selection: undefined });
    },
    commands: [
      command('sortAscending', 'Sort A to Z', (context) => sortSelection(context, latest, 'ascending', notify)),
      command('sortDescending', 'Sort Z to A', (context) => sortSelection(context, latest, 'descending', notify)),
      command('fillDown', 'Fill down', (context) => fillSelection(context, latest, 'down', notify), ['Mod+D']),
      command('fillRight', 'Fill right', (context) => fillSelection(context, latest, 'right', notify), ['Mod+R']),
    ],
  });
}
