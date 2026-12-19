/**
 * @file adapter.test.ts
 * @description Tests the offline adapter: it builds complete records, appends native extensions, stringifies documents and hands the
 * right arguments to the engine, and refuses to work without a workspace or on records the device does not have.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { syncedItem } from './engine/itemMerge';
import { newItem } from '@/test-utils/syncHarness';

const HLC = { ts: 1, counter: 0, node: 'n' };

const engine = {
  recordItemChange: vi.fn(async (_op: string, input: Record<string, unknown>) => ({ ...input, _syncStatus: 'pending', _hlc: { ts: 1, counter: 0, node: 'n' }, _fieldHLCs: {} })),
  moveItems: vi.fn(async () => undefined),
  copyItems: vi.fn(async () => undefined),
  trashItem: vi.fn(async () => undefined),
  restoreItem: vi.fn(async () => undefined),
  nestItems: vi.fn<(workspace: string, pageId: string, ids: string[], folderId: string) => Promise<void>>(async () => undefined),
  promoteItem: vi.fn<(workspace: string, id: string, folderId?: string) => Promise<void>>(async () => undefined),
  demoteItem: vi.fn(async () => undefined),
  recordTaskChange: vi.fn(async () => undefined),
};
vi.mock('./engine', () => ({ syncEngine: engine }));

const adapter = await import('./adapter');
const { offlineDb, saveLocalItem, saveLocalTask } = await import('./offlineDb');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

beforeEach(async () => {
  vi.clearAllMocks();
  await offlineDb.items.clear();
  await offlineDb.tasks.clear();
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
});

describe('items', () => {
  it('creates a complete item with the extension of its type and a stringified document', async () => {
    const item = await adapter.offlineCreateItem({ type: 'page', name: 'Budget', doc: { b1: { id: 'b1' } } });
    expect(item).toMatchObject({ workspace: 'w', type: 'page', name: 'Budget.dpage', parent: '', path: '/', deleted: '', nativeCount: 0 });
    expect(item.id).toMatch(/^[a-z0-9]{15}$/);

    const [operation, input, options] = engine.recordItemChange.mock.calls[0] as unknown as [string, { id: string }, { doc: string }];
    expect(operation).toBe('create');
    expect(input.id).toBe(item.id);
    expect(JSON.parse(options.doc)).toEqual({ b1: { id: 'b1' } });
  });

  it('keeps an extension that is already there, and leaves folders alone', async () => {
    expect((await adapter.offlineCreateItem({ type: 'tasks', name: 'Todo.DTASKS' })).name).toBe('Todo.DTASKS');
    expect((await adapter.offlineCreateItem({ type: 'folder', name: 'Photos' })).name).toBe('Photos');
  });

  it('puts a new item under the path of its local parent', async () => {
    await saveLocalItem(syncedItem(newItem('f', 'folder', 'F', { path: '/top/', nativeCount: 1 }), { ts: 1, counter: 0, node: 'n' }));
    expect((await adapter.offlineCreateItem({ type: 'page', name: 'Inside', parent: 'f' })).path).toBe('/top/f/');
    expect((await adapter.offlineCreateItem({ type: 'page', name: 'Unknown parent', parent: 'zzz' })).path).toBe('/zzz/');
  });

  it('updates with the changed fields and the document as a string', async () => {
    await adapter.offlineUpdateItem('p', { color: 'red', doc: { b1: 1 } });
    expect(engine.recordItemChange).toHaveBeenCalledWith('update', { id: 'p', workspace: 'w', color: 'red' }, { changedFields: ['color'], doc: '{"b1":1}' });
  });

  it('passes structural operations to the engine with the current workspace', async () => {
    await adapter.offlineMoveItems(['a'], 'f');
    await adapter.offlineCopyItems(['a'], 'root');
    await adapter.offlineTrashItem('a');
    await adapter.offlineRestoreItem('a');
    await adapter.offlineDemoteItem('f');
    expect(engine.moveItems).toHaveBeenCalledWith('w', ['a'], 'f');
    expect(engine.copyItems).toHaveBeenCalledWith('w', ['a'], 'root', [], []);
    expect(engine.trashItem).toHaveBeenCalledWith('w', 'a');
    expect(engine.restoreItem).toHaveBeenCalledWith('w', 'a', undefined);
    expect(engine.demoteItem).toHaveBeenCalledWith('w', 'f');
  });

  it('adds a subpage to a plain page by promoting it first, into a folder whose id the new page already uses', async () => {
    await saveLocalItem(syncedItem(newItem('p', 'page', 'Plan.dpage'), HLC));
    const sub = await adapter.offlineAddSubpage('p', 'Sub');

    expect(engine.promoteItem).toHaveBeenCalledTimes(1);
    const folderId = engine.promoteItem.mock.calls[0]?.[2] as unknown as string;
    expect(folderId).toMatch(/^[a-z0-9]{15}$/);
    expect(sub).toMatchObject({ type: 'page', name: 'Sub.dpage', parent: folderId });
  });

  it('adds a subpage to an index page inside its own folder, without promoting', async () => {
    await saveLocalItem(syncedItem({ ...newItem('f', 'folder', 'Plan'), index: 'p' }, HLC));
    await saveLocalItem(syncedItem({ ...newItem('p', 'page', 'Plan.dpage'), parent: 'f' }, HLC));
    const sub = await adapter.offlineAddSubpage('p', 'Sub');

    expect(engine.promoteItem).not.toHaveBeenCalled();
    expect(sub.parent).toBe('f');
  });

  it('moves pages onto a page as one nest call with a fresh folder id', async () => {
    await adapter.offlineMovePagesOnto(['a', 'b'], 'p');

    expect(engine.nestItems).toHaveBeenCalledWith('w', 'p', ['a', 'b'], expect.stringMatching(/^[a-z0-9]{15}$/));
    expect(engine.promoteItem).not.toHaveBeenCalled();
    expect(engine.moveItems).not.toHaveBeenCalled();
  });

  it('refuses to work without a workspace', async () => {
    useWorkspaceStore.setState({ currentWorkspaceId: null });
    await expect(adapter.offlineCreateItem({ type: 'page', name: 'X' })).rejects.toThrow('No workspace');
    await expect(adapter.offlineTrashItem('a')).rejects.toThrow('No workspace');
  });
});

describe('tasks', () => {
  const stored = { id: 't1', workspace: 'w', list: 'l', title: 'Write', completed: false };

  beforeEach(async () => {
    await saveLocalTask({ ...stored, _syncStatus: 'synced', _hlc: { ts: 1, counter: 0, node: 'n' }, _fieldHLCs: {} });
  });

  it('creates a task in the current workspace', async () => {
    const task = await adapter.offlineCreateTask({ title: 'New', list: 'l', completed: true });
    expect(task).toMatchObject({ workspace: 'w', list: 'l', title: 'New', completed: true });
    expect(task.completedAt).toBeDefined();
    expect(engine.recordTaskChange).toHaveBeenCalledWith('create', task);
  });

  it('updates a stored task and names the changed fields', async () => {
    await adapter.offlineUpdateTask('t1', { completed: true });
    expect(engine.recordTaskChange).toHaveBeenCalledWith('update', { id: 't1', workspace: 'w', completed: true }, ['completed']);
  });

  it('refuses a task the device does not have', async () => {
    await expect(adapter.offlineUpdateTask('nope', { title: 'x' })).rejects.toThrow('not in the local sync set');
    await expect(adapter.offlineDeleteTask('nope')).rejects.toThrow('not in the local sync set');
  });

  it('deletes a stored task without its sync metadata', async () => {
    await adapter.offlineDeleteTask('t1');
    expect(engine.recordTaskChange).toHaveBeenCalledWith('delete', stored);
  });
});

describe('reads', () => {
  it('lists the items and tasks of the workspace without sync metadata, and without items marked deleted', async () => {
    const hlc = { ts: 1, counter: 0, node: 'n' };
    await saveLocalItem(syncedItem(newItem('a', 'page', 'A.dpage'), hlc));
    await saveLocalItem({ ...syncedItem(newItem('b', 'page', 'B.dpage'), hlc), _syncStatus: 'deleted' });
    await saveLocalTask({ id: 't', workspace: 'w', list: 'l', title: 'T', completed: false, _syncStatus: 'synced', _hlc: hlc, _fieldHLCs: {} });

    const items = await adapter.loadOfflineItems();
    expect(items.map((i) => i.id)).toEqual(['a']);
    expect(items[0]).not.toHaveProperty('_syncStatus');
    expect((await adapter.loadOfflineTasks()).map((t) => t.id)).toEqual(['t']);
  });
});
