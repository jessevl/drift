/**
 * @file journalNav.test.ts
 * @description Tests the journal arrows' targets: the nearest existing entry before and after a day, skipping gaps, deleted entries and pages outside the Journal folder.
 */
import { describe, expect, it } from 'vitest';
import type { Item } from '@/items/types';
import { journalNeighbours } from './journalNav';

const item = (id: string, name: string, parent: string, extra: Partial<Item> = {}): Item => ({ id, name, parent, system: '', deleted: '', ...extra }) as Item;
const world = (...items: Item[]): Record<string, Item> => Object.fromEntries(items.map((entry) => [entry.id, entry]));
const journal = item('j', 'Journal', 'pages', { system: 'journal' });

describe('journalNeighbours', () => {
  it('finds the nearest earlier and later entries, skipping days without one', () => {
    const entries = [item('a', '2026-12-01.dpage', 'j'), item('b', '2026-12-04.dpage', 'j'), item('c', '2026-12-09.dpage', 'j')];
    const result = journalNeighbours(entries[1] as Item, world(journal, ...entries));
    expect(result?.day).toBe('2026-12-04');
    expect(result?.previous?.id).toBe('a');
    expect(result?.next?.id).toBe('c');
  });

  it('has no next entry for the latest day and no previous for the first', () => {
    const entries = [item('a', '2026-12-01.dpage', 'j'), item('c', '2026-12-09.dpage', 'j')];
    expect(journalNeighbours(entries[1] as Item, world(journal, ...entries))?.next).toBeNull();
    expect(journalNeighbours(entries[0] as Item, world(journal, ...entries))?.previous).toBeNull();
  });

  it('ignores deleted entries and pages elsewhere, and is null for an ordinary page', () => {
    const current = item('b', '2026-12-04.dpage', 'j');
    const gone = item('x', '2026-12-03.dpage', 'j', { deleted: '2026-12-05T10:00:00Z' });
    const elsewhere = item('y', '2026-12-02.dpage', 'other');
    const result = journalNeighbours(current, world(journal, current, gone, elsewhere));
    expect(result?.previous).toBeNull();
    const plain = item('p', 'Notes.dpage', 'j');
    expect(journalNeighbours(plain, world(journal, plain))).toBeNull();
    expect(journalNeighbours(elsewhere, world(journal, elsewhere))).toBeNull();
  });
});
