/**
 * @file locks.test.ts
 * @description View locks: locking and unlocking a view, and the check that refuses edits of a locked view.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { lockedViewChanged, setViewLocked } from './locks';
import { emptyBaseDoc, newViewDef } from './types';

describe('setViewLocked', () => {
  it('locks a view and unlocks it again, dropping the server\'s lockedBy', () => {
    const doc = emptyBaseDoc();
    const id = doc.viewOrder[0] as string;
    const locked = setViewLocked(doc, id, true);
    expect(locked.views[id]?.locked).toBe(true);
    const stamped = { ...locked, views: { ...locked.views, [id]: { ...locked.views[id], lockedBy: 'u1' } } } as typeof locked;
    const unlocked = setViewLocked(stamped, id, false);
    expect(unlocked.views[id]?.locked).toBeUndefined();
    expect('lockedBy' in (unlocked.views[id] ?? {})).toBe(false);
    expect(doc.views[id]?.locked).toBeUndefined();
  });
});

describe('lockedViewChanged', () => {
  const doc = emptyBaseDoc();
  const id = doc.viewOrder[0] as string;
  const locked = setViewLocked(doc, id, true);

  it('lets an unchanged locked view and every other view change', () => {
    const withMore = { ...locked, views: { ...locked.views, v_new: newViewDef('v_new', 'Board', 'kanban') }, viewOrder: [...locked.viewOrder, 'v_new'] };
    expect(lockedViewChanged(locked, withMore)).toBeNull();
    expect(lockedViewChanged(locked, locked)).toBeNull();
  });

  it('names a locked view that is edited or deleted', () => {
    const edited = { ...locked, views: { ...locked.views, [id]: { ...locked.views[id], name: 'Other' } } } as typeof locked;
    expect(lockedViewChanged(locked, edited)).toBe('Grid');
    const rest = Object.fromEntries(Object.entries(locked.views).filter(([key]) => key !== id));
    expect(lockedViewChanged(locked, { ...locked, views: rest })).toBe('Grid');
  });

  it('allows unlocking and nothing else', () => {
    expect(lockedViewChanged(locked, setViewLocked(locked, id, false))).toBeNull();
    const unlockedAndEdited = { ...setViewLocked(locked, id, false), views: { [id]: { ...locked.views[id], locked: undefined, name: 'Other' } } } as typeof locked;
    expect(lockedViewChanged(locked, unlockedAndEdited)).toBe('Grid');
  });
});
