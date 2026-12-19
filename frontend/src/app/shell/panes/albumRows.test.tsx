/**
 * @file albumRows.test.tsx
 * @description Tests the album rows of the Photos pane: the three most recently changed, the current album marked, and each row's photo count (with "+" past the server's cap).
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { Item } from '@/items/types';
import { albumRows } from './albumRows';

const album = (id: string, name: string, updated = '2026-01-01'): Item => ({ id, name: `${name}.dalbum`, type: 'album', deleted: false, updated }) as unknown as Item;
const byId = { b: album('b', 'Kitchen'), a: album('a', 'Lisbon') };

describe('albumRows', () => {
  it('lists the three most recently changed albums, newest first', () => {
    const many = { a: album('a', 'A', '2026-01-01'), b: album('b', 'B', '2026-03-01'), c: album('c', 'C', '2026-02-01'), d: album('d', 'D', '2026-04-01') };
    expect(albumRows(many, '/drive').map((row) => row.label)).toEqual(['D', 'B', 'C']);
  });

  it('breaks a tie by name and marks the open album', () => {
    const rows = albumRows(byId, '/i/a');
    expect(rows.map((row) => [row.label, row.current])).toEqual([['Kitchen', false], ['Lisbon', true]]);
  });

  it('carries the counts that are known, and a plus past the cap', () => {
    const rows = albumRows(byId, '/drive', { a: { count: 1000, capped: true, bytes: 0, videos: 0, cover: null }, b: { count: 9, capped: false, bytes: 0, videos: 0, cover: null } });
    expect(rows.map((row) => [row.count, row.countLabel])).toEqual([[9, undefined], [1000, '1,000+']]);
  });

  it('shows no number before the counts arrive', () => {
    expect(albumRows(byId, '/drive').map((row) => row.count)).toEqual([undefined, undefined]);
  });
});
