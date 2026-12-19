/**
 * @file itemUiStores.test.ts
 * @description Tests the small stores of the item UI kit: the drag in progress, the clipboard, in-place rename, the destination picker and item menu requests, the delete confirmation, the stage stats, visited folders, starred state, people names and thumbnail tokens.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as blobsApi from '@/api/blobsApi';
import * as itemStateApi from '@/api/itemStateApi';
import * as peopleApi from '@/api/peopleApi';
import { makeItem } from '@/test-utils/items';
import { useClipboardStore } from './clipboardStore';
import { useDeleteConfirmStore } from './deleteConfirmStore';
import { useDestinationPickerStore } from './destinationPickerStore';
import { selectIsDragging, useDragStore } from './dragStore';
import { useItemMenuStore } from './itemMenuStore';
import { useItemStateStore } from './itemStateStore';
import { selectPersonName, usePeopleStore } from './peopleStore';
import { useRenameStore } from './renameStore';
import { useStageStatsStore } from './stageStatsStore';
import { useThumbTokenStore } from './thumbTokenStore';
import { useVisitedFoldersStore } from './visitedFoldersStore';

vi.mock('@/api/blobsApi', () => ({ fetchBlobTokens: vi.fn() }));
vi.mock('@/api/itemStateApi', () => ({ fetchItemStates: vi.fn(), saveItemState: vi.fn(), saveOpened: vi.fn() }));
vi.mock('@/api/peopleApi', () => ({ fetchPeople: vi.fn() }));

const a = makeItem({ id: 'a' });
const b = makeItem({ id: 'b' });

describe('dragStore', () => {
  beforeEach(() => useDragStore.getState().end());

  it('knows when an item drag is going on', () => {
    expect(selectIsDragging(useDragStore.getState())).toBe(false);
    useDragStore.getState().start([a, b]);
    expect(selectIsDragging(useDragStore.getState())).toBe(true);
    expect(useDragStore.getState().items).toEqual([a, b]);
  });

  it('starts every drag with no target and no Alt', () => {
    useDragStore.getState().setCopy(true);
    useDragStore.getState().setTarget({ id: 'x', name: 'X', refusal: null });
    useDragStore.getState().start([a]);
    expect(useDragStore.getState()).toMatchObject({ copy: false, target: null });
  });

  it('keeps the same state when nothing changed, so a repeated dragover does not re-render', () => {
    useDragStore.getState().start([a]);
    useDragStore.getState().setTarget({ id: 'x', name: 'X', refusal: null });
    const before = useDragStore.getState();
    useDragStore.getState().setTarget({ id: 'x', name: 'X', refusal: null });
    useDragStore.getState().setCopy(false);
    expect(useDragStore.getState()).toBe(before);
  });

  it('forgets everything at the end', () => {
    useDragStore.getState().start([a]);
    useDragStore.getState().setExternal(true);
    useDragStore.getState().end();
    expect(useDragStore.getState()).toMatchObject({ items: [], target: null, external: false, copy: false });
  });
});

describe('clipboardStore', () => {
  it('keeps the items whole, with the mode', () => {
    useClipboardStore.getState().set([a], 'cut');
    expect(useClipboardStore.getState()).toMatchObject({ items: [a], mode: 'cut' });
    useClipboardStore.getState().clear();
    expect(useClipboardStore.getState().items).toEqual([]);
  });
});

describe('renameStore', () => {
  it('names the item being renamed', () => {
    useRenameStore.getState().start('a');
    expect(useRenameStore.getState().renamingId).toBe('a');
    useRenameStore.getState().stop();
    expect(useRenameStore.getState().renamingId).toBeNull();
  });
});

describe('destinationPickerStore and itemMenuStore', () => {
  it('open for items and close', () => {
    useDestinationPickerStore.getState().request('copy', [a]);
    expect(useDestinationPickerStore.getState()).toMatchObject({ open: true, mode: 'copy', items: [a] });
    useDestinationPickerStore.getState().close();
    expect(useDestinationPickerStore.getState()).toMatchObject({ open: false, items: [] });

    useItemMenuStore.getState().open('tag', [a, b], { x: 1, y: 2 });
    expect(useItemMenuStore.getState().overlay).toEqual({ kind: 'tag', items: [a, b], anchor: { x: 1, y: 2 }, extra: [], surface: 'stage', names: 'app', openPage: false });
    useItemMenuStore.getState().close();
    expect(useItemMenuStore.getState().overlay).toBeNull();
  });
});

describe('deleteConfirmStore', () => {
  it('runs the callback only on confirm', () => {
    const onConfirm = vi.fn();
    useDeleteConfirmStore.getState().requestDelete({ count: 2, onConfirm });
    expect(useDeleteConfirmStore.getState()).toMatchObject({ isOpen: true, count: 2 });
    useDeleteConfirmStore.getState().cancel();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(useDeleteConfirmStore.getState().isOpen).toBe(false);

    useDeleteConfirmStore.getState().requestDelete({ count: 0, onConfirm });
    useDeleteConfirmStore.getState().confirm();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(useDeleteConfirmStore.getState().isOpen).toBe(false);
  });
});

describe('stageStatsStore and visitedFoldersStore', () => {
  it('publishes and clears the listing’s numbers, keeping the state when they did not change', () => {
    useStageStatsStore.getState().publish({ count: 3, hasMore: false, size: 10 });
    const before = useStageStatsStore.getState();
    useStageStatsStore.getState().publish({ count: 3, hasMore: false, size: 10 });
    expect(useStageStatsStore.getState()).toBe(before);
    useStageStatsStore.getState().clear();
    expect(useStageStatsStore.getState()).toMatchObject({ count: null, hasMore: false, size: null });
  });

  it('remembers folders by id and resets', () => {
    useVisitedFoldersStore.getState().add([a, b]);
    expect(Object.keys(useVisitedFoldersStore.getState().byId)).toEqual(['a', 'b']);
    useVisitedFoldersStore.getState().reset();
    expect(useVisitedFoldersStore.getState().byId).toEqual({});
  });
});

describe('itemStateStore', () => {
  const save = vi.mocked(itemStateApi.saveItemState);
  beforeEach(() => {
    useItemStateStore.getState().reset();
    save.mockReset();
  });

  it('keeps the latest star change when an earlier answer arrives after it', async () => {
    let answerFirst: (row: itemStateApi.ItemStateRow) => void = () => {};
    save.mockImplementationOnce(() => new Promise((resolve) => { answerFirst = resolve; }));
    save.mockResolvedValueOnce({ item: 'a', starred: false });
    const first = useItemStateStore.getState().setFlag('a', 'starred', true);
    await useItemStateStore.getState().setFlag('a', 'starred', false);
    answerFirst({ item: 'a', starred: true });
    await first;
    expect(useItemStateStore.getState().byItem.a).toMatchObject({ starred: false });
  });

  it('keeps a change made while a load was in flight', async () => {
    const fetchStates = vi.mocked(itemStateApi.fetchItemStates);
    let answerLoad: (rows: itemStateApi.ItemStateRow[]) => void = () => {};
    fetchStates.mockImplementationOnce(() => new Promise((resolve) => { answerLoad = resolve; }));
    save.mockResolvedValueOnce({ item: 'a', starred: true });
    const load = useItemStateStore.getState().load('ws');
    await useItemStateStore.getState().setFlag('a', 'starred', true);
    answerLoad([{ item: 'b', starred: true }]);
    await load;
    expect(useItemStateStore.getState().byItem.a).toMatchObject({ starred: true });
    expect(useItemStateStore.getState().byItem.b).toMatchObject({ starred: true });
  });

  it('loads the starred items of a workspace by item', async () => {
    vi.mocked(itemStateApi.fetchItemStates).mockResolvedValue([{ item: 'a', starred: true }]);
    await useItemStateStore.getState().load('w');
    expect(useItemStateStore.getState().byItem.a).toMatchObject({ starred: true });
  });

  it('shows a star at once and keeps what the server answers', async () => {
    save.mockImplementation(async (item, patch) => ({ item, starred: patch.starred ?? false }));
    const done = useItemStateStore.getState().setFlag('a', 'starred', true);
    expect(useItemStateStore.getState().byItem.a?.starred).toBe(true);
    expect(await done).toBe(true);
    expect(useItemStateStore.getState().byItem.a).toMatchObject({ item: 'a', starred: true });
  });

  it('puts the flag back and says so when the save fails', async () => {
    save.mockRejectedValue(new Error('offline'));
    expect(await useItemStateStore.getState().setFlag('a', 'starred', true)).toBe(false);
    expect(useItemStateStore.getState().byItem.a).toBeUndefined();

    useItemStateStore.setState({ byItem: { a: { item: 'a', starred: true } } });
    expect(await useItemStateStore.getState().setFlag('a', 'starred', false)).toBe(false);
    expect(useItemStateStore.getState().byItem.a?.starred).toBe(true);
  });

  it('records an opened item once a minute per item and forgets a failed write', async () => {
    const saveOpened = vi.mocked(itemStateApi.saveOpened);
    saveOpened.mockReset();
    saveOpened.mockResolvedValue();
    const { recordOpened } = useItemStateStore.getState();
    recordOpened('a', 1_000);
    recordOpened('a', 30_000);
    recordOpened('b', 30_000);
    expect(saveOpened.mock.calls).toEqual([['a'], ['b']]);
    recordOpened('a', 61_001);
    expect(saveOpened).toHaveBeenCalledTimes(3);

    saveOpened.mockRejectedValueOnce(new Error('offline'));
    recordOpened('c', 100_000);
    await Promise.resolve();
    await Promise.resolve();
    recordOpened('c', 101_000);
    expect(saveOpened.mock.calls.filter(([id]) => id === 'c')).toHaveLength(2);
  });

  it('survives a failed load', async () => {
    vi.mocked(itemStateApi.fetchItemStates).mockRejectedValue(new Error('offline'));
    await expect(useItemStateStore.getState().load('w')).resolves.toBeUndefined();
  });
});

describe('peopleStore', () => {
  const fetchPeople = vi.mocked(peopleApi.fetchPeople);
  beforeEach(() => {
    fetchPeople.mockReset();
    usePeopleStore.setState({ names: {}, workspace: null });
  });

  it('loads names once per workspace and says "Someone" for an unknown user', async () => {
    fetchPeople.mockResolvedValue([{ id: 'u1', name: 'Ada' }]);
    await usePeopleStore.getState().load('w');
    await usePeopleStore.getState().load('w');
    expect(fetchPeople).toHaveBeenCalledTimes(1);
    expect(selectPersonName('u1')(usePeopleStore.getState())).toBe('Ada');
    expect(selectPersonName('nobody')(usePeopleStore.getState())).toBe('Someone');
  });

  it('tries again after a failed load', async () => {
    fetchPeople.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([{ id: 'u1', name: 'Ada' }]);
    await usePeopleStore.getState().load('w');
    await usePeopleStore.getState().load('w');
    expect(fetchPeople).toHaveBeenCalledTimes(2);
    expect(usePeopleStore.getState().names).toEqual({ u1: 'Ada' });
  });
});

describe('thumbTokenStore', () => {
  const fetchTokens = vi.mocked(blobsApi.fetchBlobTokens);
  beforeEach(() => {
    fetchTokens.mockReset();
    useThumbTokenStore.setState({ tokens: {} });
  });

  it('asks for the tokens of one frame in a single call', async () => {
    fetchTokens.mockResolvedValue({ s1: 't1', s2: 't2' });
    useThumbTokenStore.getState().request('s1');
    useThumbTokenStore.getState().request('s2');
    useThumbTokenStore.getState().request('s1');
    await vi.waitFor(() => expect(useThumbTokenStore.getState().tokens.s2?.token).toBe('t2'));
    expect(fetchTokens).toHaveBeenCalledTimes(1);
    expect(fetchTokens.mock.calls[0]?.[0]).toEqual(['s1', 's2']);
  });

  it('does not ask again for a fresh token', async () => {
    useThumbTokenStore.setState({ tokens: { s1: { token: 't1', at: Date.now() } } });
    useThumbTokenStore.getState().request('s1');
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(fetchTokens).not.toHaveBeenCalled();
  });

  it('asks again once a token is old', async () => {
    fetchTokens.mockResolvedValue({ s1: 'fresh' });
    useThumbTokenStore.setState({ tokens: { s1: { token: 'old', at: Date.now() - 51 * 60 * 1000 } } });
    useThumbTokenStore.getState().request('s1');
    await vi.waitFor(() => expect(useThumbTokenStore.getState().tokens.s1?.token).toBe('fresh'));
  });
});
