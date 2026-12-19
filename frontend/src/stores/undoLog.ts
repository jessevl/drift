/**
 * @file undoLog.ts
 * @description The undo history of each base on this device, kept in IndexedDB (`drift-undo`) so ⌘Z still works after a reload: the newest 100 steps of each side per base, for the 30 bases used last. A private window or a blocked database makes every call a no-op; the history then lasts for the session.
 * Used by: the bases row actions (features/bases/grid/useRowActions.ts), sign-out.
 *
 * The steps are plain data (cell values, row ids, document parts); a base's history is dropped with its workspace on
 * sign-out, like the rows it refers to.
 */
import Dexie, { type Table } from 'dexie';

/** The newest steps kept per side and base. */
export const UNDO_KEPT = 100;
/** The most bases whose history is kept. */
export const UNDO_BASES = 30;

export interface StoredUndo<Entry> {
  base: string;
  workspace: string;
  savedAt: number;
  undos: Entry[];
  redos: Entry[];
}

class UndoDatabase extends Dexie {
  stacks!: Table<StoredUndo<unknown>, string>;

  constructor() {
    super('drift-undo');
    this.version(1).stores({ stacks: 'base, workspace, savedAt' });
  }
}

let database: UndoDatabase | null = null;

function db(): UndoDatabase | null {
  if (database) return database;
  try {
    database = new UndoDatabase();
  } catch {
    database = null;
  }
  return database;
}

/** The kept history of a base, or null. */
export async function readUndoLog<Entry>(base: string): Promise<{ undos: Entry[]; redos: Entry[] } | null> {
  try {
    const record = await db()?.stacks.get(base);
    return record ? { undos: record.undos as Entry[], redos: record.redos as Entry[] } : null;
  } catch {
    return null;
  }
}

/** Keeps the history of a base (bounded), and forgets the bases used longest ago. */
export async function writeUndoLog<Entry>(base: string, workspace: string, undos: Entry[], redos: Entry[]): Promise<void> {
  try {
    const table = db()?.stacks;
    if (!table) return;
    await table.put({ base, workspace, savedAt: Date.now(), undos: undos.slice(-UNDO_KEPT), redos: redos.slice(-UNDO_KEPT) });
    const count = await table.count();
    if (count > UNDO_BASES) {
      const oldest = await table.orderBy('savedAt').limit(count - UNDO_BASES).primaryKeys();
      await table.bulkDelete(oldest);
    }
  } catch {
    // The history is a convenience: a failed write only costs it after a reload.
  }
}

/** Forgets the history of every base of a workspace (sign-out). */
export async function clearUndoLog(workspace: string): Promise<void> {
  try {
    await db()?.stacks.where('workspace').equals(workspace).delete();
  } catch {
    // see above
  }
}
