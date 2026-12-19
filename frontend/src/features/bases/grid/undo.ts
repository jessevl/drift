/**
 * @file undo.ts
 * @description The undo and redo stack of one base: each entry knows how to reverse and repeat itself as cell changes, rows to trash or restore, and changes to the document (fields and views). Pure data that survives JSON, so the stack can be kept across a reload (undoLog.ts); the grid applies the entries through the row and document stores.
 * Used by: the row actions (⌘Z, ⇧⌘Z, the toolbar's undo and redo).
 *
 * Undo never overwrites a collaborator. An entry remembers the clock of its last write; a cell whose clock is newer was
 * changed by someone else since and is left alone. A document part (a field, a view, the field order) is written back
 * only while it still holds what this entry wrote.
 */
import type { BaseDoc } from '@/items/bases/types';
import type { CellChanges } from './clipboard';

/** One part of the document an entry changed: a field or a view (`key` with `id`), or a top-level key such as `fieldOrder`. */
export interface DocPatch {
  key: string;
  id?: string;
  before: unknown;
  after: unknown;
}

/** One undoable step: cell changes, rows to delete or restore, a row's parent, and document parts. */
export interface Change {
  set?: CellChanges;
  remove?: string[];
  restore?: string[];
  /** Puts a row under a parent ('' is the top level), keeping its order key. */
  parent?: { id: string; order: string; parentRow: string };
}

export interface UndoEntry {
  label: string;
  undo: Change;
  redo: Change;
  /** The document parts of the step (undo writes `before`, redo `after`). */
  doc?: DocPatch[];
  /** The clock of the entry's last cell write: a cell with a newer clock was changed by someone else since. */
  clock?: string;
}

const LIMIT = 200;

export interface StackData {
  undos: UndoEntry[];
  redos: UndoEntry[];
}

export class UndoStack {
  private undos: UndoEntry[] = [];
  private redos: UndoEntry[] = [];

  /** Records a step; a new step ends the redo history. */
  push(entry: UndoEntry): void {
    this.undos.push(entry);
    if (this.undos.length > LIMIT) this.undos.shift();
    this.redos = [];
  }

  get canUndo(): boolean {
    return this.undos.length > 0;
  }

  get canRedo(): boolean {
    return this.redos.length > 0;
  }

  /** The change that reverses the last step, which then waits to be redone. */
  undo(): UndoEntry | undefined {
    const entry = this.undos.pop();
    if (entry) this.redos.push(entry);
    return entry;
  }

  redo(): UndoEntry | undefined {
    const entry = this.redos.pop();
    if (entry) this.undos.push(entry);
    return entry;
  }

  /** The stack as plain data, the newest `limit` steps of each side. */
  toData(limit = LIMIT): StackData {
    return { undos: this.undos.slice(-limit), redos: this.redos.slice(-limit) };
  }

  /** Puts steps kept from an earlier session under the ones of this session. */
  restore(data: StackData): void {
    this.undos = [...data.undos, ...this.undos].slice(-LIMIT);
    if (this.redos.length === 0) this.redos = data.redos.slice(-LIMIT);
  }
}

/** The step for a cell edit: the old values come from the rows as they were. */
export function cellEdit(label: string, before: CellChanges, after: CellChanges): UndoEntry {
  return { label, undo: { set: before }, redo: { set: after } };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The parts of the document that differ between two versions: each field, each view, and every other top-level key. */
export function diffDoc(before: BaseDoc, after: BaseDoc): DocPatch[] {
  const patches: DocPatch[] = [];
  for (const key of ['fields', 'views'] as const) {
    const ids = new Set([...Object.keys(before[key]), ...Object.keys(after[key])]);
    for (const id of ids) {
      if (!same(before[key][id], after[key][id])) patches.push({ key, id, before: before[key][id] ?? null, after: after[key][id] ?? null });
    }
  }
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (key === 'fields' || key === 'views') continue;
    if (!same(before[key], after[key])) patches.push({ key, before: before[key] ?? null, after: after[key] ?? null });
  }
  return patches;
}

/**
 * Writes one side of the patches into a document: `undo` writes `before` where the document still holds `after`, `redo`
 * the other way. Parts someone else changed since are counted as conflicts and left alone.
 */
export function applyDocPatches(doc: BaseDoc, patches: DocPatch[], direction: 'undo' | 'redo'): { doc: BaseDoc; conflicts: number } {
  let next: BaseDoc = doc;
  let conflicts = 0;
  for (const patch of patches) {
    const expect = direction === 'undo' ? patch.after : patch.before;
    const value = direction === 'undo' ? patch.before : patch.after;
    if (patch.id !== undefined && (patch.key === 'fields' || patch.key === 'views')) {
      const map = { ...next[patch.key] } as Record<string, unknown>;
      if (!same(map[patch.id], expect)) {
        conflicts += 1;
        continue;
      }
      if (value === null) delete map[patch.id];
      else map[patch.id] = value;
      next = { ...next, [patch.key]: map };
    } else {
      if (!same(next[patch.key], expect)) {
        conflicts += 1;
        continue;
      }
      const copy: Record<string, unknown> = { ...next };
      if (value === null) delete copy[patch.key];
      else copy[patch.key] = value;
      next = copy as BaseDoc;
    }
  }
  return { doc: next, conflicts };
}

/** The cells of a change whose clock is newer than the entry's own write: a collaborator changed them since. */
export function staleCells(set: CellChanges, clock: string | undefined, clocks: Map<string, Record<string, string>>): Set<string> {
  const stale = new Set<string>();
  if (!clock) return stale;
  for (const [rowId, cells] of Object.entries(set)) {
    const hlc = clocks.get(rowId);
    if (!hlc) continue;
    for (const field of Object.keys(cells)) if ((hlc[field] ?? '') > clock) stale.add(`${rowId}|${field}`);
  }
  return stale;
}

/** A change without the cells listed as stale. */
export function withoutCells(set: CellChanges, stale: Set<string>): CellChanges {
  if (stale.size === 0) return set;
  const out: CellChanges = {};
  for (const [rowId, cells] of Object.entries(set)) {
    for (const [field, value] of Object.entries(cells)) if (!stale.has(`${rowId}|${field}`)) (out[rowId] ??= {})[field] = value;
  }
  return out;
}
