/**
 * @file recentPlaces.test.ts
 * @description The recent places the create chooser and the place picker offer: used before opened, each once, only folders that still exist, the excluded ones left out, up to the limit.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { recentPlaces } from './recentPlaces';

const snapshot = treeSnapshot({
  Recipes: { type: 'folder', children: {} },
  Trips: { type: 'folder', children: {} },
  Work: { type: 'folder', children: {} },
  Old: { type: 'folder', fields: { deleted: '2026-01-01 00:00:00.000Z' }, children: {} },
  Note: {},
});
const ids = (items: { id: string }[]) => items.map((item) => item.id);

describe('recentPlaces', () => {
  it('lists the folders used first, then the ones opened, each once', () => {
    expect(ids(recentPlaces(snapshot, { used: ['Trips', 'Recipes'], opened: ['Recipes', 'Work'] }))).toEqual(['Trips', 'Recipes', 'Work']);
  });

  it('skips what is gone, deleted or not a folder', () => {
    expect(ids(recentPlaces(snapshot, { used: ['Missing', 'Old', 'Note', 'Work'], opened: [] }))).toEqual(['Work']);
  });

  it('leaves out the excluded places and stops at the limit', () => {
    expect(ids(recentPlaces(snapshot, { used: ['Trips', 'Recipes', 'Work'], opened: [] }, new Set(['Trips']), 1))).toEqual(['Recipes']);
  });
});
