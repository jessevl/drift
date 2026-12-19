/**
 * @file useRowActions.ts
 * @description The writes of a base view: setting cells (recording how to undo them), creating rows (one or a batch), deleting rows with an undo toast, changes to fields and views, and undo and redo over the base's stack. Everything goes through the row and document stores, so it works offline. The stack is kept on the device across a reload (stores/undoLog.ts).
 * Used by: the grid, the toolbar, the field menu and field panel, the view tabs and the record panel.
 *
 * Undo and redo check before they write: a cell a collaborator changed since (its clock is newer than this step's own
 * write) and a field or view someone else changed are left as they are, and a toast says how many.
 */
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import type { BaseDoc, BaseRow, CellValue } from '@/items/bases/types';
import { useBaseDocStore } from '@/stores/baseDocStore';
import { useBaseRowsStore } from '@/stores/baseRowsStore';
import { readUndoLog, writeUndoLog } from '@/stores/undoLog';
import { readCellClocks } from '@/sync/bases/baseRows';
import type { CellChanges } from './clipboard';
import { UndoStack, applyDocPatches, cellEdit, diffDoc, staleCells, withoutCells, type UndoEntry } from './undo';

/** One undo stack per base, loaded from the device the first time the base opens in this session. */
const stacks = new Map<string, UndoStack>();
const listeners = new Set<() => void>();
let version = 0;
const bump = () => {
  version += 1;
  listeners.forEach((l) => l());
};

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Keeps the stack on the device a moment after it changed. */
function persist(baseId: string): void {
  if (saveTimers.has(baseId)) return;
  saveTimers.set(
    baseId,
    setTimeout(() => {
      saveTimers.delete(baseId);
      const stack = stacks.get(baseId);
      const workspace = useBaseRowsStore.getState().bases[baseId]?.workspace ?? '';
      if (stack) {
        const data = stack.toData();
        void writeUndoLog(baseId, workspace, data.undos, data.redos);
      }
    }, 300),
  );
}

function stackOf(baseId: string): UndoStack {
  let stack = stacks.get(baseId);
  if (!stack) {
    const made = new UndoStack();
    stack = made;
    stacks.set(baseId, made);
    void readUndoLog<UndoEntry>(baseId).then((data) => {
      if (!data) return;
      made.restore(data);
      bump();
    });
  }
  return stack;
}

export interface RowActions {
  /** Writes cell changes; `rows` are the rows as they are now, for the undo step. `newRows` are created in the same step, in one batch (a paste past the last row). */
  setCells: (changes: CellChanges, rows: Map<string, BaseRow>, label?: string, newRows?: Record<string, CellValue>[]) => void;
  /** Adds a row at the end and returns it (null when the base is not open). */
  addRow: (cells?: Record<string, CellValue>, parentRow?: string) => Promise<BaseRow | null>;
  /** Moves a row under another row ('' for the top level), keeping its place in the order. */
  setParent: (row: BaseRow, parentRow: string) => void;
  deleteRows: (ids: string[]) => void;
  /** Changes the document (fields, views); with a label the change is a step of the undo history. */
  updateDoc: (change: (doc: BaseDoc) => BaseDoc, label?: string) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

/** Says how many parts of a step were left alone because a collaborator changed them since. */
function reportConflicts(label: string, cells: number, parts: number): void {
  if (cells === 0 && parts === 0) return;
  const what = [cells > 0 ? `${cells} ${cells === 1 ? 'cell' : 'cells'}` : '', parts > 0 ? `${parts} ${parts === 1 ? 'field or view setting' : 'field or view settings'}` : ''].filter(Boolean).join(' and ');
  toastError(`${label}: ${what} changed by someone else since and ${cells + parts === 1 ? 'was' : 'were'} left as ${cells + parts === 1 ? 'it is' : 'they are'}`);
}

export function useRowActions(baseId: string): RowActions {
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
  );
  const stack = stackOf(baseId);
  const store = useBaseRowsStore;

  const record = useCallback(
    (entry: UndoEntry) => {
      stack.push(entry);
      bump();
      persist(baseId);
    },
    [baseId, stack],
  );

  /** Applies one side of a step, leaving alone what a collaborator changed since. */
  const run = useCallback(
    async (entry: UndoEntry, direction: 'undo' | 'redo') => {
      const change = direction === 'undo' ? entry.undo : entry.redo;
      const s = store.getState();
      let cellConflicts = 0;
      let docConflicts = 0;
      if (change.restore?.length) await s.restoreRows(baseId, change.restore);
      if (change.set && Object.keys(change.set).length > 0) {
        const stale = staleCells(change.set, entry.clock, await readCellClocks(Object.keys(change.set)));
        cellConflicts = stale.size;
        const set = withoutCells(change.set, stale);
        if (Object.keys(set).length > 0) {
          const clock = await s.setCells(baseId, set);
          if (clock) entry.clock = clock;
        }
      }
      if (change.remove?.length) await s.deleteRows(baseId, change.remove);
      if (change.parent) await s.moveRow(baseId, change.parent.id, change.parent.order, change.parent.parentRow);
      const patches = entry.doc;
      if (patches?.length) {
        const docs = useBaseDocStore.getState();
        const current = docs.docs[baseId];
        if (current) {
          const result = applyDocPatches(current, patches, direction);
          docConflicts = result.conflicts;
          if (result.doc !== current) await docs.update(baseId, (d) => applyDocPatches(d, patches, direction).doc);
        }
      }
      reportConflicts(direction === 'undo' ? `Undo ${entry.label.toLowerCase()}` : `Redo ${entry.label.toLowerCase()}`, cellConflicts, docConflicts);
      persist(baseId);
    },
    [baseId, store],
  );

  return useMemo<RowActions>(
    () => ({
      setCells: (changes, rows, label = 'Edit cells', newRows) => {
        const before: CellChanges = {};
        const after: CellChanges = {};
        for (const [rowId, cells] of Object.entries(changes)) {
          const row = rows.get(rowId);
          if (!row) continue;
          for (const [field, value] of Object.entries(cells)) {
            const old = row.data[field] ?? null;
            if (JSON.stringify(old) === JSON.stringify(value ?? null)) continue;
            (before[rowId] ??= {})[field] = old;
            (after[rowId] ??= {})[field] = value ?? null;
          }
        }
        const creating = (newRows ?? []).length > 0;
        if (Object.keys(after).length === 0 && !creating) return;
        const entry = cellEdit(label, before, after);
        record(entry);
        const s = store.getState();
        void (async () => {
          if (Object.keys(after).length > 0) entry.clock = (await s.setCells(baseId, after)) || undefined;
          if (creating) {
            const made = await s.createRows(baseId, (newRows ?? []).map((cells) => ({ cells })));
            const ids = made.map((r) => r.id);
            entry.undo.remove = ids;
            entry.redo.restore = ids;
          }
          persist(baseId);
        })();
      },
      addRow: async (cells, parentRow) => {
        const row = await store.getState().createRow(baseId, { ...(cells ? { cells } : {}), ...(parentRow ? { parentRow } : {}) });
        if (row) record({ label: 'Add row', undo: { remove: [row.id] }, redo: { restore: [row.id] } });
        return row;
      },
      setParent: (row, parentRow) => {
        if (row.parentRow === parentRow) return;
        const before = row.parentRow;
        record({ label: 'Move row', undo: { parent: { id: row.id, order: row.order, parentRow: before } }, redo: { parent: { id: row.id, order: row.order, parentRow } } });
        void store.getState().moveRow(baseId, row.id, row.order, parentRow);
      },
      deleteRows: (ids) => {
        if (ids.length === 0) return;
        record({ label: 'Delete rows', undo: { restore: ids }, redo: { remove: ids } });
        void store.getState().deleteRows(baseId, ids);
        toastSuccess(ids.length === 1 ? 'Row deleted (Undo with ⌘Z)' : `${ids.length} rows deleted (Undo with ⌘Z)`);
      },
      updateDoc: (change, label) => {
        const docs = useBaseDocStore.getState();
        const before = docs.docs[baseId];
        if (!before) return;
        let after: BaseDoc | null = null;
        void docs.update(baseId, (d) => {
          after = change(d);
          return after;
        });
        // The store applies the change at once (or refuses it, for a locked view): record only what it took.
        const applied = useBaseDocStore.getState().docs[baseId];
        if (!label || after === null || !applied || applied !== after || applied === before) return;
        const patches = diffDoc(before, applied);
        if (patches.length > 0) record({ label, undo: {}, redo: {}, doc: patches });
      },
      undo: () => {
        const entry = stack.undo();
        if (entry) {
          bump();
          void run(entry, 'undo');
        }
      },
      redo: () => {
        const entry = stack.redo();
        if (entry) {
          bump();
          void run(entry, 'redo');
        }
      },
      canUndo: stack.canUndo,
      canRedo: stack.canRedo,
    }),
    // `version` changes when the stack does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseId, stack, run, record, store, version],
  );
}
