/**
 * @file recentPlacesStore.test.ts
 * @description The per-device memory of places: newest first without repeats, kept apart per workspace, capped; the last add also counts as a use; the page side is kept per view.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { placesOfWorkspace, useRecentPlacesStore } from './recentPlacesStore';

const store = () => useRecentPlacesStore.getState();

describe('recentPlacesStore', () => {
  beforeEach(() => useRecentPlacesStore.setState({ byWorkspace: {}, pageSideByView: {} }));

  it('puts the newest place first, once, per workspace', () => {
    store().recordUse('w1', 'a');
    store().recordUse('w1', 'b');
    store().recordUse('w1', 'a');
    store().recordOpen('w2', 'c');
    expect(placesOfWorkspace(store(), 'w1')).toMatchObject({ used: ['a', 'b'], opened: [] });
    expect(placesOfWorkspace(store(), 'w2')).toMatchObject({ used: [], opened: ['c'] });
    expect(placesOfWorkspace(store(), null)).toEqual({ used: [], opened: [] });
  });

  it('keeps eight places', () => {
    for (const id of ['1', '2', '3', '4', '5', '6', '7', '8', '9']) store().recordOpen('w', id);
    expect(placesOfWorkspace(store(), 'w').opened).toEqual(['9', '8', '7', '6', '5', '4', '3', '2']);
  });

  it('remembers the last add, which also uses its folder', () => {
    store().recordAdd('w', { entry: { id: 'page', label: 'Page', type: 'page' }, parent: 'f' });
    expect(placesOfWorkspace(store(), 'w')).toMatchObject({ used: ['f'], lastAdd: { parent: 'f', entry: { id: 'page' } } });
  });

  it('keeps the page side per view', () => {
    store().setPageSide('pages', 'next');
    expect(store().pageSideByView).toEqual({ pages: 'next' });
  });
});
