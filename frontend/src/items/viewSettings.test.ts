/**
 * @file viewSettings.test.ts
 * @description Tests the defaults of each kind of container, reading stored view settings of any shape, the filter count and the snapshot a saved view keeps.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { activeFilterCount, DEFAULT_COLUMNS, readViewSettings, resolveViewSettings } from './viewSettings';

describe('defaults', () => {
  it('shows plain folders as a table and page folders as a list', () => {
    expect(resolveViewSettings({ pageFolder: false }, null).mode).toBe('table');
    expect(resolveViewSettings({ pageFolder: true }, null).mode).toBe('list');
  });

  it('maps the modes that are gone to the nearest kept one', () => {
    expect(resolveViewSettings({ pageFolder: false }, { mode: 'cards' }).mode).toBe('grid');
    expect(resolveViewSettings({ pageFolder: false }, { mode: 'board' }).mode).toBe('table');
    // The list belongs to a page folder's subpages; a drive folder shows its table.
    expect(resolveViewSettings({ pageFolder: false }, { mode: 'list' }).mode).toBe('table');
    expect(resolveViewSettings({ pageFolder: true }, { mode: 'cards' }).mode).toBe('list');
    expect(resolveViewSettings({ pageFolder: true }, { mode: 'grid' }).mode).toBe('list');
  });

  it('fills in everything for a container with no settings', () => {
    expect(resolveViewSettings({ pageFolder: false }, null)).toEqual({
      mode: 'table',
      indexPlacement: 'above',
      sort: { by: 'name', dir: 'asc' },
      columns: [...DEFAULT_COLUMNS],
      filters: {},
      groupBy: 'none',
      description: '',
      hideSubpagesInTree: false,
    });
    expect(resolveViewSettings({ pageFolder: true }, undefined).mode).toBe('list');
    // Subpages follow the manual order of the Pages tree; a drive folder sorts by name.
    expect(resolveViewSettings({ pageFolder: true }, undefined).sort).toEqual({ by: 'order', dir: 'asc' });
  });

  it('lets stored settings win over the defaults', () => {
    const view = resolveViewSettings({ pageFolder: false }, { mode: 'grid', sort: { by: 'updated', dir: 'desc' }, indexPlacement: 'below', columns: ['type'] });
    expect(view).toMatchObject({ mode: 'grid', sort: { by: 'updated', dir: 'desc' }, indexPlacement: 'below', columns: ['type'] });
  });
});

describe('readViewSettings', () => {
  it('round-trips the subpage grouping and the hidden-in-tree flag', () => {
    const stored = { groupBy: 'editor', hideSubpagesInTree: true, sort: { by: 'created', dir: 'desc' } };
    expect(readViewSettings(stored)).toEqual(stored);
    expect(resolveViewSettings({ pageFolder: true }, stored)).toMatchObject({ groupBy: 'editor', hideSubpagesInTree: true });
    expect(readViewSettings({ hideSubpagesInTree: 'yes' }).hideSubpagesInTree).toBeUndefined();
  });

  it('ignores what it does not understand, field by field', () => {
    expect(readViewSettings('nonsense')).toEqual({});
    expect(readViewSettings([])).toEqual({});
    expect(readViewSettings({ mode: 'carousel', sort: { by: 'color' }, columns: 'size', indexPlacement: 'middle' })).toEqual({ columns: undefined });
  });

  it('reads the new sort fields and keeps folders among the files only when they were switched off', () => {
    expect(readViewSettings({ sort: { by: 'created', dir: 'desc' } }).sort).toEqual({ by: 'created', dir: 'desc' });
    expect(readViewSettings({ sort: { by: 'kind', dir: 'asc', foldersFirst: false } }).sort).toEqual({ by: 'kind', dir: 'asc', foldersFirst: false });
    expect(readViewSettings({ sort: { by: 'name', dir: 'asc', foldersFirst: true } }).sort).toEqual({ by: 'name', dir: 'asc' });
  });

  it('keeps known columns in their canonical order and drops unknown ones', () => {
    expect(readViewSettings({ columns: ['tags', 'size', 'bogus', 'modified'] }).columns).toEqual(['tags', 'modified', 'size']);
  });

  it('reads filters, dropping empty and unknown values', () => {
    const settings = readViewSettings({ filters: { tab: 'page', kinds: ['pdf', 7], modified: 'week', people: ['u1'], tags: [] } });
    expect(settings.filters).toEqual({ tab: 'page', kinds: ['pdf'], modified: 'week', people: ['u1'] });
    expect(readViewSettings({ filters: { tab: 'planet', modified: 'any' } }).filters).toEqual({});
  });

  it('ignores the saved views Drive used to keep', () => {
    const settings = readViewSettings({ mode: 'grid', savedViews: [{ id: 'a', name: 'First', order: 0, settings: { mode: 'visual' } }] });
    expect(settings).toEqual({ mode: 'grid' });
    expect(resolveViewSettings({ pageFolder: false }, { savedViews: [{ id: 'a' }] })).not.toHaveProperty('savedViews');
  });
});

describe('activeFilterCount', () => {
  it('counts each kind of filter once', () => {
    expect(activeFilterCount({})).toBe(0);
    expect(activeFilterCount({ tab: 'all', modified: 'any', tags: [] })).toBe(0);
    expect(activeFilterCount({ tab: 'page', kinds: ['pdf', 'image'], modified: 'week', people: ['u'], tags: ['a', 'b'] })).toBe(5);
  });
});
