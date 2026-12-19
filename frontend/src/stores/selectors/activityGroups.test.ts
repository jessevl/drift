/**
 * @file activityGroups.test.ts
 * @description Tests the activity bursts: which neighbours merge, which never do, the merged count and names, thumbnails and the undo plan.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { ActivityAction, ActivityEntry } from '@/api/homeApi';
import { groupActivity } from './activityGroups';

let seq = 0;
function entry(action: ActivityAction, minutesAgo: number, overrides: Partial<Omit<ActivityEntry, 'data'>> & { data?: Partial<NonNullable<ActivityEntry['data']>> } = {}): ActivityEntry {
  seq += 1;
  const { data, ...rest } = overrides;
  return {
    id: `e${seq}`,
    item: `i${seq}`,
    actor: 'u1',
    actorName: 'Mila',
    action,
    created: new Date(Date.UTC(2026, 9, 20, 12, 0) - minutesAgo * 60_000).toISOString().replace('T', ' '),
    data: { name: `File ${seq}.dpage`, type: 'page', parent: 'f1', count: 1, names: [`File ${seq}.dpage`], ...data },
    ...rest,
  };
}

describe('groupActivity', () => {
  it('merges neighbouring adds by one person under one folder into a burst with the summed count', () => {
    const groups = groupActivity([entry('created', 0), entry('created', 2), entry('created', 5)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ count: 3, action: 'created' });
    expect(groups[0]?.merged.data).toMatchObject({ count: 3, type: 'page' });
    expect(groups[0]?.thumbs).toHaveLength(3);
  });

  it('folds neighbouring new versions into one burst of its own, apart from uploads', () => {
    const groups = groupActivity([entry('versioned', 0, { data: { type: 'file' } }), entry('versioned', 2, { data: { type: 'file' } }), entry('uploaded', 3)]);
    expect(groups.map((g) => [g.action, g.count])).toEqual([
      ['versioned', 2],
      ['uploaded', 1],
    ]);
    expect(groups[0]?.undo).toBeNull();
  });

  it('keeps other people, other actions, other folders and long gaps apart', () => {
    const groups = groupActivity([
      entry('created', 0),
      entry('created', 1, { actor: 'u2', actorName: 'Jelle' }),
      entry('deleted', 2),
      entry('created', 3, { data: { parent: 'f2' } }),
      entry('created', 40),
    ]);
    expect(groups.map((g) => g.count)).toEqual([1, 1, 1, 1, 1]);
  });

  it('never merges renames, edits or task rows', () => {
    const groups = groupActivity([entry('renamed', 0), entry('renamed', 1), entry('task_completed', 2, { data: { count: 1 } }), entry('task_completed', 3, { data: { count: 1 } })]);
    expect(groups).toHaveLength(4);
  });

  it('clears the type when a burst mixes kinds, and keeps the first three names', () => {
    const groups = groupActivity([entry('created', 0, { data: { type: 'file', names: ['a.png'] } }), entry('created', 1, { data: { type: 'page', names: ['b'] } }), entry('created', 2), entry('created', 3)]);
    expect(groups[0]?.merged.data?.type).toBe('');
    expect(groups[0]?.merged.data?.names).toHaveLength(3);
    expect(groups[0]?.thumbs).toHaveLength(4);
  });

  it('can undo single adds (trash) and single deletes (restore) but not combined rows or moves', () => {
    const added = groupActivity([entry('created', 0), entry('created', 1)])[0];
    expect(added?.undo).toMatchObject({ kind: 'trash' });
    expect(added?.undo?.ids).toHaveLength(2);
    expect(groupActivity([entry('deleted', 0)])[0]?.undo).toMatchObject({ kind: 'restore' });
    expect(groupActivity([entry('created', 0, { data: { count: 14 } })])[0]?.undo).toBeNull();
    expect(groupActivity([entry('moved', 0)])[0]?.undo).toBeNull();
  });

  it('drops the Undo of a delete that was restored since, and of an add that was trashed since (D8)', () => {
    const deleted = entry('deleted', 5, { item: 'x' });
    const restored = entry('restored', 1, { item: 'x' });
    const groups = groupActivity([restored, deleted]);
    expect(groups.map((g) => g.action)).toEqual(['restored', 'deleted']);
    expect(groups[1]?.undo).toBeNull();
    // Deleted again after the restore: the newest delete can be undone once more.
    const again = groupActivity([entry('deleted', 0, { item: 'x' }), restored, deleted]);
    expect(again[0]?.undo).toMatchObject({ kind: 'restore' });
    const added = entry('created', 9, { item: 'y' });
    expect(groupActivity([entry('deleted', 2, { item: 'y' }), added])[1]?.undo).toBeNull();
  });

  it('returns nothing for an empty feed', () => {
    expect(groupActivity([])).toEqual([]);
  });
});
