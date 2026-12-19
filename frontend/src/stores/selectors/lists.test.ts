/**
 * @file lists.test.ts
 * @description Tests the list selectors of the dedicated views: task lists grouped under their folder, including the hidden Inbox, and trashed lists left out.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { tasksLists } from './lists';

describe('tasksLists', () => {
  const snapshot = treeSnapshot({
    tasks: {
      type: 'folder',
      fields: { system: 'tasks' },
      children: {
        inbox: { type: 'tasks', name: 'Inbox.dtasks', fields: { system: 'inbox', hidden: true } },
        work: { type: 'tasks', name: 'Work.dtasks' },
        gone: { type: 'tasks', name: 'Gone.dtasks', fields: { deleted: '2026-01-01' } },
        secret: { type: 'tasks', name: 'Secret.dtasks', fields: { hidden: true } },
      },
    },
  });

  it('lists the visible task lists and the Inbox, not trashed or other hidden ones', () => {
    const lists = tasksLists(snapshot).flatMap((group) => group.lists.map((l) => l.id));
    expect(lists.sort()).toEqual(['inbox', 'work']);
  });

});
