/**
 * @file viewModes.test.ts
 * @description Tests the Sort pill's label and menu entries, and that the display switch names Drift line drawings.
 * Used by: Vitest.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SortSpec } from '@/items/types';
import { resolveViewSettings } from '@/items/viewSettings';
import { directionWords, pickSort, SWITCH_MODES, sortEntries, sortLabel } from './viewModes';

const view = (sort: SortSpec) => resolveViewSettings({ pageFolder: false }, { sort });

describe('sortLabel', () => {
  it('names the field and the direction', () => {
    expect(sortLabel({ by: 'updated', dir: 'desc' })).toBe('Modified · newest');
    expect(sortLabel({ by: 'updated', dir: 'asc' })).toBe('Modified · oldest');
    expect(sortLabel({ by: 'name', dir: 'asc' })).toBe('Name · A to Z');
    expect(sortLabel({ by: 'size', dir: 'desc' })).toBe('Size · largest');
  });

  it('leaves the direction out of the manual order', () => {
    expect(sortLabel({ by: 'order', dir: 'asc' })).toBe('Manual order');
  });
});

describe('pickSort', () => {
  it('turns the current field around and starts another one in its own direction', () => {
    expect(pickSort({ by: 'name', dir: 'asc' }, 'name')).toEqual({ by: 'name', dir: 'desc' });
    expect(pickSort({ by: 'name', dir: 'desc' }, 'updated')).toEqual({ by: 'updated', dir: 'desc' });
    expect(pickSort({ by: 'updated', dir: 'desc', foldersFirst: false }, 'size')).toEqual({ by: 'size', dir: 'asc', foldersFirst: false });
  });
});

describe('directionWords', () => {
  it('says the direction in full, and nothing for the manual order', () => {
    expect(directionWords({ by: 'created', dir: 'desc' })).toBe('Newest first');
    expect(directionWords({ by: 'order', dir: 'asc' })).toBe('');
  });
});

describe('sortEntries', () => {
  it('lists the fields under "Sort by", marks the current one, then offers the direction as a segment and the Folders first switch', () => {
    const entries = sortEntries(view({ by: 'updated', dir: 'desc' }), vi.fn());
    expect(entries.map((entry) => entry.label)).toEqual(['Name', 'Modified', 'Created', 'Size', 'Kind', 'Manual order', 'Direction', 'Folders first']);
    expect(entries[0]?.heading).toBe('Sort by');
    expect(entries.filter((entry) => entry.checked).map((entry) => entry.label)).toEqual(['Modified']);
    const direction = entries.find((entry) => entry.id === 'sort-direction');
    expect(direction?.segments).toMatchObject({ value: 'desc', options: [{ label: 'Oldest first' }, { label: 'Newest first' }] });
    expect(entries.find((entry) => entry.id === 'sort-folders-first')?.toggle).toEqual({ on: true });
  });

  it('keeps the direction when the field changes, except dates start newest first', () => {
    const onChange = vi.fn();
    const entries = sortEntries(view({ by: 'name', dir: 'desc' }), onChange);
    entries.find((entry) => entry.id === 'sort-size')?.onSelect();
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'size', dir: 'asc' } });
    entries.find((entry) => entry.id === 'sort-updated')?.onSelect();
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'updated', dir: 'desc' } });
    entries.find((entry) => entry.id === 'sort-created')?.onSelect();
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'created', dir: 'desc' } });
    entries.find((entry) => entry.id === 'sort-kind')?.onSelect();
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'kind', dir: 'asc' } });
    entries.find((entry) => entry.id === 'sort-direction')?.segments?.onPick('asc');
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'name', dir: 'asc' } });
  });

  it('switches Folders first off and on, and keeps it off when the field changes', () => {
    const onChange = vi.fn();
    sortEntries(view({ by: 'name', dir: 'asc' }), onChange)
      .find((entry) => entry.id === 'sort-folders-first')
      ?.onSelect();
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'name', dir: 'asc', foldersFirst: false } });

    const mixed = sortEntries(view({ by: 'name', dir: 'asc', foldersFirst: false }), onChange);
    expect(mixed.find((entry) => entry.id === 'sort-folders-first')?.toggle).toEqual({ on: false });
    mixed.find((entry) => entry.id === 'sort-size')?.onSelect();
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'size', dir: 'asc', foldersFirst: false } });
    mixed.find((entry) => entry.id === 'sort-folders-first')?.onSelect();
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'name', dir: 'asc' } });
  });

  it('has no direction for the manual order', () => {
    expect(sortEntries(view({ by: 'order', dir: 'asc' }), vi.fn()).map((entry) => entry.id)).toEqual([
      'sort-name',
      'sort-updated',
      'sort-created',
      'sort-size',
      'sort-kind',
      'sort-order',
      'sort-folders-first',
    ]);
  });
});

describe('SWITCH_MODES', () => {
  it('draws List, Grid and Visual with Drift line names', () => {
    expect(SWITCH_MODES.map((mode) => [mode.label, mode.line])).toEqual([
      ['List', 'list'],
      ['Grid', 'allboards'],
      ['Visual', 'visual'],
    ]);
  });
});
