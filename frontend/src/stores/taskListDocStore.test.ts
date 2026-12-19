/**
 * @file taskListDocStore.test.ts
 * @description A read of a list's document that started before a local change must not bring the old value back.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { syncEngine } from '@/sync/engine';
import type { ItemDocResult } from '@/sync/engine/contentLoader';
import { offlineUpdateItem } from '@/sync/adapter';
import { makeItem } from '@/test-utils/items';
import { useTaskListDocStore } from './taskListDocStore';

vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: vi.fn() }));
vi.mock('@/sync/engine', () => ({ syncEngine: { ensureDoc: vi.fn(), subscribe: vi.fn() } }));

const ensureDoc = vi.mocked(syncEngine.ensureDoc);

function docResult(mode: string): ItemDocResult {
  return {
    item: makeItem({ id: 'list', type: 'tasks', name: 'List.dtasks' }),
    doc: JSON.stringify({ sections: [], viewSettings: { mode } }),
    contentAvailableOffline: true,
    contentMayBeIncomplete: false,
  };
}

describe('taskListDocStore', () => {
  beforeEach(() => {
    useTaskListDocStore.getState().reset();
    ensureDoc.mockReset();
    vi.mocked(offlineUpdateItem).mockResolvedValue();
  });

  it('keeps a view mode chosen while the document was still loading', async () => {
    let answer: (value: ItemDocResult) => void = () => {};
    ensureDoc.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const loading = useTaskListDocStore.getState().ensure('list');
    await useTaskListDocStore.getState().update('list', { settings: { mode: 'board' } });
    answer(docResult('list'));
    await loading;
    expect(useTaskListDocStore.getState().docs.list?.settings.mode).toBe('board');
  });

  it('applies a read when nothing changed locally', async () => {
    ensureDoc.mockResolvedValueOnce(docResult('board'));
    await useTaskListDocStore.getState().refresh('list');
    expect(useTaskListDocStore.getState().docs.list?.settings.mode).toBe('board');
  });
});
