/**
 * @file metaLine.test.ts
 * @description Tests the metadata line of a phone row.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { metaLineOf, nameHint } from './metaLine';

const NOW = Date.parse('2026-01-01T12:00:00Z');

describe('metaLineOf', () => {
  it('shows the age and the size of a file', () => {
    const line = metaLineOf(makeItem({ id: 'a', type: 'file', name: 'plan.pdf', size: 2_400_000, updated: '2026-01-01 11:59:30.000Z' }), NOW);
    expect(line).toMatch(/ · 2\.\d MB$/);
  });

  it('counts the subpages of a page folder and leaves the size out for native items', () => {
    const folder = makeItem({ id: 'f', type: 'folder', index: 'i', nativeCount: 4, size: 900, updated: '2026-01-01 11:59:30.000Z' });
    expect(metaLineOf(folder, NOW)).toMatch(/^3 subpages · /);
    expect(metaLineOf({ ...folder, nativeCount: 2 }, NOW)).toMatch(/^1 subpage · /);
    expect(metaLineOf(makeItem({ id: 'p', type: 'page', size: 500 }), NOW)).not.toMatch(/B$/);
  });
});

describe('nameHint', () => {
  it('reads the counter of a page folder and says nothing for the rest', () => {
    expect(nameHint(makeItem({ id: 'f', type: 'folder', index: 'i', nativeCount: 4 }))).toBe('3 subpages');
    expect(nameHint(makeItem({ id: 'f', type: 'folder', index: 'i', nativeCount: 1 }))).toBeNull();
    expect(nameHint(makeItem({ id: 'g', type: 'folder', nativeCount: 9 }))).toBeNull();
  });

  it('counts the direct children of a plain folder, from its counter, and says nothing for an empty one or a file', () => {
    expect(nameHint(makeItem({ id: 'g', type: 'folder', childCount: 12 }))).toBe('12 items');
    expect(nameHint(makeItem({ id: 'g', type: 'folder', childCount: 1 }))).toBe('1 item');
    expect(nameHint(makeItem({ id: 'g', type: 'folder', childCount: 0 }))).toBeNull();
    expect(nameHint(makeItem({ id: 'p', type: 'page', childCount: 3 }))).toBeNull();
  });
});
