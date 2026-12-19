/**
 * @file starred.test.ts
 * @description Tests the starred-in-view selector: only starred, undeleted pages, by name.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { starredInView } from './starred';

describe('starredInView', () => {
  const snapshot = treeSnapshot({ Zed: {}, Alpha: {}, Plain: {}, Board: { type: 'whiteboard' as const } });

  it('lists starred pages by name and skips other types, unstarred and unknown items', () => {
    const states = { Zed: { starred: true }, Alpha: { starred: true }, Board: { starred: true }, Plain: { starred: false }, gone: { starred: true } };
    expect(starredInView(snapshot, states, 'pages').map((i) => i.id)).toEqual(['Alpha', 'Zed']);
  });

  it('is empty without stars', () => {
    expect(starredInView(snapshot, {}, 'pages')).toEqual([]);
  });
});
