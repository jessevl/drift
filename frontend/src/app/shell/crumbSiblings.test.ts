/**
 * @file crumbSiblings.test.ts
 * @description Tests the folders listed in a breadcrumb's sibling menu.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { siblingFolders } from './crumbSiblings';

const snapshot = treeSnapshot({
  Projects: { children: { Riverside: { children: { A: { type: 'page' }, B: { type: 'page' } } }, Attic: { type: 'folder', fields: { color: 'teal' } }, Notes: { type: 'page' } } },
  Archive: { type: 'folder' },
});

describe('siblingFolders', () => {
  it('lists the folders under a parent by name, with counts, and marks the current one', () => {
    const list = siblingFolders(snapshot, 'Projects', 'Riverside');
    expect(list.map((s) => s.name)).toEqual(['Attic', 'Riverside']);
    expect(list.find((s) => s.current)?.id).toBe('Riverside');
    expect(list.find((s) => s.id === 'Riverside')?.count).toBe(2);
  });

  it('uses a folder own color, else the type color', () => {
    const list = siblingFolders(snapshot, 'Projects', 'Attic');
    expect(list.find((s) => s.id === 'Attic')?.color).toBe('var(--hue-teal-stroke)');
    expect(list.find((s) => s.id === 'Riverside')?.color).toMatch(/^#/);
  });

  it('lists the top-level folders for the root', () => {
    expect(siblingFolders(snapshot, '', 'Projects').map((s) => s.name)).toEqual(['Archive', 'Projects']);
  });
});
