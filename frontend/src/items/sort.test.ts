/**
 * @file sort.test.ts
 * @description Tests the listing comparator: plain folders first in every sort and direction, page folders among the files.
 */
import { describe, expect, it } from 'vitest';
import { itemComparator } from './sort';
import type { Item, SortField } from './types';

function make(id: string, name: string, type: Item['type'], extra: Partial<Item> = {}): Item {
  return { id, name, type, index: '', updated: '2026-01-01 00:00:00.000Z', size: 0, order: 0, ...extra } as Item;
}

const items = [
  make('file', 'Zed.bin', 'file'),
  make('book', 'Aardvark', 'folder', { index: 'idx' }),
  make('plain', 'Middle', 'folder'),
];

describe('itemComparator', () => {
  const fields: SortField[] = ['name', 'updated', 'created', 'kind', 'size', 'order'];
  for (const by of fields) {
    for (const dir of ['asc', 'desc'] as const) {
      it(`lists plain folders first and page folders among files by ${by} ${dir}`, () => {
        const ids = [...items].sort(itemComparator({ by, dir })).map((i) => i.id);
        expect(ids[0]).toBe('plain');
        if (by === 'name') expect(ids.slice(1)).toEqual(dir === 'asc' ? ['book', 'file'] : ['file', 'book']);
      });
    }
  }

  it('orders by created and by kind (type, then name)', () => {
    const rows = [
      make('b', 'B', 'page', { created: '2026-02-01 00:00:00.000Z' }),
      make('a', 'A', 'tasks', { created: '2026-01-01 00:00:00.000Z' }),
      make('c', 'C', 'page', { created: '2026-03-01 00:00:00.000Z' }),
    ];
    expect([...rows].sort(itemComparator({ by: 'created', dir: 'desc' })).map((i) => i.id)).toEqual(['c', 'b', 'a']);
    expect([...rows].sort(itemComparator({ by: 'kind', dir: 'asc' })).map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });

  it('puts folders among the files when foldersFirst is off', () => {
    const rows = [make('file', 'Zed.bin', 'file'), make('plain', 'Middle', 'folder'), make('first', 'Alpha.bin', 'file')];
    expect([...rows].sort(itemComparator({ by: 'name', dir: 'asc', foldersFirst: false })).map((i) => i.id)).toEqual(['first', 'plain', 'file']);
    expect([...rows].sort(itemComparator({ by: 'name', dir: 'asc' })).map((i) => i.id)).toEqual(['plain', 'first', 'file']);
  });
});

describe('natural name order', () => {
  it('lists f2 before f10 and ignores case', () => {
    const rows = ['f10.txt', 'F2.txt', 'f1.txt', 'f100.txt', 'f3.txt'].map((n) => make(n, n, 'file'));
    expect(rows.sort(itemComparator({ by: 'name', dir: 'asc' })).map((i) => i.name)).toEqual(['f1.txt', 'F2.txt', 'f3.txt', 'f10.txt', 'f100.txt']);
    expect(rows.sort(itemComparator({ by: 'name', dir: 'desc' })).map((i) => i.name)[0]).toBe('f100.txt');
  });
});
