/**
 * @file queryFilters.test.ts
 * @description Tests the palette's plain-language filters: kinds, people ("from Mila", "from:Mila", "from me"), time ranges, finished words only, merging and removing chips.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { extractFilters, filterChips, mergeFilters, withoutChip } from './queryFilters';

const people = [
  { id: 'u1', name: 'Jelle Verbeek' },
  { id: 'u2', name: 'Mila' },
  { id: 'u3', name: 'Mila Smith' },
];

describe('extractFilters', () => {
  it('turns "pdf from Mila last week" into three filters and keeps the rest as text', () => {
    const result = extractFilters('pdf from Mila last week floor ', people);
    expect(result.filters).toEqual({ kinds: ['pdf'], people: ['u2'], modified: 'week' });
    expect(result.rest).toBe('floor ');
  });

  it('leaves the word still being typed alone', () => {
    expect(extractFilters('pdf', people)).toEqual({ filters: {}, rest: 'pdf' });
    expect(extractFilters('pdf floor', people)).toEqual({ filters: { kinds: ['pdf'] }, rest: 'floor' });
    expect(extractFilters('from Mila', people).filters).toEqual({});
    expect(extractFilters('from Mila last', people)).toEqual({ filters: { people: ['u2'] }, rest: 'last' });
  });

  it('prefers the full name when two people share a first name', () => {
    expect(extractFilters('from Mila Smith ', people).filters.people).toEqual(['u3']);
    expect(extractFilters('from mila ', people).filters.people).toEqual(['u2']);
    expect(extractFilters('by Jelle ', people).filters.people).toEqual(['u1']);
  });

  it('reads "from me", the colon forms and plural kinds', () => {
    expect(extractFilters('from me ', people, 'u1').filters.people).toEqual(['u1']);
    expect(extractFilters('type:pdf from:Mila ', people).filters).toEqual({ kinds: ['pdf'], people: ['u2'] });
    expect(extractFilters('images videos ', people).filters.kinds).toEqual(['image', 'video']);
    expect(extractFilters('task lists ', people).filters.kinds).toEqual(['tasks']);
  });

  it('leaves "from" alone when no person follows, and ordinary words alone', () => {
    expect(extractFilters('from nobody ', people)).toEqual({ filters: {}, rest: 'from nobody ' });
    expect(extractFilters('floor plan ', people)).toEqual({ filters: {}, rest: 'floor plan ' });
  });

  it('reads the time phrases', () => {
    expect(extractFilters('today ', people).filters.modified).toBe('today');
    expect(extractFilters('this month ', people).filters.modified).toBe('month');
    expect(extractFilters('last 7 days ', people).filters.modified).toBe('week');
    expect(extractFilters('past year ', people).filters.modified).toBe('year');
  });
});

describe('chips', () => {
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? 'Someone';

  it('describes the filters in reading order', () => {
    expect(filterChips({ kinds: ['pdf'], people: ['u2'], modified: 'week' }, nameOf).map((c) => c.label)).toEqual(['PDF', 'from Mila', 'Past 7 days']);
    expect(filterChips({ modified: 'any' }, nameOf)).toEqual([]);
  });

  it('merges new filters into the current ones', () => {
    expect(mergeFilters({ kinds: ['pdf'], modified: 'week' }, { kinds: ['image'], people: ['u2'], modified: 'month' })).toEqual({ kinds: ['pdf', 'image'], people: ['u2'], modified: 'month' });
  });

  it('removes one chip at a time', () => {
    const filters = { kinds: ['pdf', 'image'] as const, people: ['u2'], modified: 'week' as const };
    expect(withoutChip({ ...filters, kinds: [...filters.kinds] }, 'kind:pdf').kinds).toEqual(['image']);
    expect(withoutChip({ ...filters, kinds: [...filters.kinds] }, 'person:u2').people).toBeUndefined();
    expect(withoutChip({ ...filters, kinds: [...filters.kinds] }, 'time').modified).toBeUndefined();
  });

  it('has a "Due soon" chip that merges and is removed like the others', () => {
    expect(filterChips({ due: 'soon' }, nameOf)).toEqual([{ key: 'due', label: 'Due soon', tone: 'time' }]);
    expect(mergeFilters({ kinds: ['pdf'] }, { due: 'soon' })).toEqual({ kinds: ['pdf'], due: 'soon' });
    expect(withoutChip({ due: 'soon' }, 'due')).toEqual({});
  });
});
