/**
 * @file locks.ts
 * @description View locks of a base: lock or unlock a view, and tell whether an edit of the document changes a locked view.
 * Used by: the base document store (it refuses such edits before they are sent), the view tabs.
 *
 * The server enforces the same rule (`patch.EnforceViewLocks`): a locked view cannot be changed or deleted; it can be
 * unlocked, with nothing else changed, by the person who locked it (`lockedBy`, set by the server) or a workspace admin.
 */
import type { BaseDoc, ViewDef } from './types';

type StoredView = ViewDef & { lockedBy?: string };

/** The view without its lock keys. */
function withoutLockKeys(view: StoredView): Record<string, unknown> {
  return Object.fromEntries(Object.entries(view).filter(([key]) => key !== 'locked' && key !== 'lockedBy'));
}

/** Locks a view, or unlocks it (which also drops the server's `lockedBy`). */
export function setViewLocked(doc: BaseDoc, viewId: string, locked: boolean): BaseDoc {
  const view = doc.views[viewId] as StoredView | undefined;
  if (!view) return doc;
  const next: StoredView = { ...view };
  delete next.locked;
  delete next.lockedBy;
  if (locked) next.locked = true;
  return { ...doc, views: { ...doc.views, [viewId]: next } };
}

function withoutLock(view: ViewDef): string {
  return JSON.stringify(withoutLockKeys(view));
}

/** The name of a locked view that `after` changes or deletes (unlocking it, and nothing else, is allowed), or null. */
export function lockedViewChanged(before: BaseDoc, after: BaseDoc): string | null {
  for (const [id, view] of Object.entries(before.views)) {
    if (view.locked !== true) continue;
    const next = after.views[id];
    if (!next || withoutLock(next) !== withoutLock(view)) return view.name;
  }
  return null;
}
