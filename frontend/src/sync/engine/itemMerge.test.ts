/**
 * @file itemMerge.test.ts
 * @description Tests for merging a server item or task into the device's copy: independent fields both survive, the newer
 * edit wins on the same field, the server's own fields always apply. Fields that did
 * not change on the server do not beat newer local edits.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';
import type { HLCTimestamp } from '../crdt';
import type { OfflineItem, OfflineTask } from '../offlineDb';
import { mergeServerItem, mergeServerTask, remoteFieldHLCs, syncedItem, ZERO_HLC } from './itemMerge';

const hlc = (ts: number, node = 'local'): HLCTimestamp => ({ ts, counter: 0, node });

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: 'i1', workspace: 'w', created: '', updated: '2026-01-01 00:00:00.000Z', createdBy: '', updatedBy: '', lastEditedBy: '', type: 'page', parent: '',
    name: 'Notes.dpage', path: '/', order: 0, icon: '', color: '', cover: null, tags: null, excerpt: '', index: '', size: 10, mime: '',
    currentVersion: '', meta: null, takenAt: '', thumbHash: '', thumbs: null, url: '', nativeCount: 0, lazyCount: 0, childCount: 0, deleted: '',
    hidden: false, system: '', dailyNoteDate: '', viewSettings: null, ...overrides,
  };
}

/** A local copy that was in sync with `base` and then had `changes` applied at time `at`. */
function pendingLocal(base: Item, changes: Partial<Item>, at: number): OfflineItem {
  const synced = syncedItem(base, hlc(1));
  const stamps = Object.fromEntries(Object.keys(changes).map((k) => [k, hlc(at)]));
  return { ...synced, ...changes, _syncStatus: 'pending', _hlc: hlc(at), _fieldHLCs: { ...synced._fieldHLCs, ...stamps } };
}

describe('mergeServerItem', () => {
  const base = item();
  const serverTime = hlc(30, 'server');

  it('keeps edits to different fields from both sides', () => {
    const local = pendingLocal(base, { color: 'red' }, 20);
    const server = item({ name: 'Renamed.dpage', updated: '2026-01-02 00:00:00.000Z' });
    const merged = mergeServerItem(local, server, serverTime);

    expect(merged.name).toBe('Renamed.dpage'); // changed on the server
    expect(merged.color).toBe('red'); // changed here, the server's color is only unchanged
    expect(merged._syncStatus).toBe('pending');
  });

  it('lets the newer edit win on the same field', () => {
    const older = pendingLocal(base, { name: 'Mine.dpage' }, 20);
    expect(mergeServerItem(older, item({ name: 'Theirs.dpage' }), serverTime).name).toBe('Theirs.dpage');

    const newer = pendingLocal(base, { name: 'Mine.dpage' }, 50);
    const merged = mergeServerItem(newer, item({ name: 'Theirs.dpage' }), serverTime);
    expect(merged.name).toBe('Mine.dpage');
    expect(merged._syncStatus).toBe('pending');
  });

  it('is synced again when the server won everything', () => {
    const merged = mergeServerItem(pendingLocal(base, { name: 'Mine.dpage' }, 20), item({ name: 'Theirs.dpage' }), serverTime);
    expect(merged._syncStatus).toBe('synced');
  });

  it('takes server-managed fields from the server even with pending local changes', () => {
    const local = pendingLocal(base, { color: 'red' }, 20);
    const merged = mergeServerItem(local, item({ size: 999, path: '/f/', excerpt: 'fresh' }), serverTime);
    expect(merged).toMatchObject({ size: 999, path: '/f/', excerpt: 'fresh', color: 'red' });
  });

  it('replaces a copy without pending changes', () => {
    const local = syncedItem(base, hlc(1));
    const merged = mergeServerItem(local, item({ name: 'Theirs.dpage', color: 'blue' }), serverTime);
    expect(merged).toMatchObject({ name: 'Theirs.dpage', color: 'blue', _syncStatus: 'synced' });
  });

  it('creates the copy when there is none', () => {
    expect(mergeServerItem(undefined, base, serverTime)._syncStatus).toBe('synced');
  });

  it('treats a local move as an edit of the parent field', () => {
    const local = pendingLocal(base, { parent: 'folder1' }, 20);
    const merged = mergeServerItem(local, item({ color: 'blue' }), serverTime);
    expect(merged.parent).toBe('folder1');
    expect(merged.color).toBe('blue');
  });

  it('does not stay pending for a field edited back to the server value', () => {
    const local = pendingLocal(base, { color: 'red' }, 20);
    const reverted: OfflineItem = { ...local, color: '' };
    expect(mergeServerItem(reverted, base, serverTime)._syncStatus).toBe('synced');
  });

  it('keeps a pending task-list document pending', () => {
    const tasks = item({ type: 'tasks', name: 'List.dtasks' });
    const local = { ...pendingLocal(tasks, {}, 20), _fieldHLCs: { doc: hlc(20) } };
    const merged = mergeServerItem({ ...local, _base: syncedItem(tasks, hlc(1))._base }, tasks, serverTime, true);
    expect(merged._syncStatus).toBe('pending');
    expect(mergeServerItem({ ...local, _base: syncedItem(tasks, hlc(1))._base }, tasks, serverTime, false)._syncStatus).toBe('synced');
  });
});

describe('remoteFieldHLCs', () => {
  it('gives fields equal to the base the zero timestamp', () => {
    const stamps = remoteFieldHLCs({ a: 1, b: 2, c: 3 }, { a: 1, b: 9 }, ['a', 'b', 'c', 'missing'], hlc(5, 'server'));
    expect(stamps).toEqual({ a: ZERO_HLC, b: hlc(5, 'server'), c: hlc(5, 'server') });
  });

  it('stamps every field when there is no base', () => {
    expect(remoteFieldHLCs({ a: 1 }, undefined, ['a'], hlc(5))).toEqual({ a: hlc(5) });
  });
});

describe('mergeServerTask', () => {
  const task: TaskRecord = { id: 't1', workspace: 'w', list: 'l', title: 'Write', completed: false };
  const synced = (t: TaskRecord): OfflineTask => ({
    ...t, _syncStatus: 'synced', _hlc: hlc(1), _fieldHLCs: { title: hlc(1), completed: hlc(1), list: hlc(1) }, _base: { title: t.title, completed: t.completed, list: t.list },
  });

  it('keeps a local completion and a remote title change', () => {
    const local: OfflineTask = { ...synced(task), completed: true, _syncStatus: 'pending', _fieldHLCs: { title: hlc(1), completed: hlc(20), list: hlc(1) } };
    const merged = mergeServerTask(local, { ...task, title: 'Write more' }, hlc(30, 'server'));
    expect(merged).toMatchObject({ title: 'Write more', completed: true, _syncStatus: 'pending' });
  });

  it('replaces a task without pending changes', () => {
    const merged = mergeServerTask(synced(task), { ...task, title: 'New' }, hlc(30, 'server'));
    expect(merged).toMatchObject({ title: 'New', _syncStatus: 'synced' });
  });
});
