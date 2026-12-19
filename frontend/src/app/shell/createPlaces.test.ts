/**
 * @file createPlaces.test.ts
 * @description The places the create chooser offers from where the person is: Inside this page and Next to it on a page (a plain page and the index of a page folder alike), Here in a folder, Next to it beside an open file, then recent places not shown yet; and the place a tree row stands for.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { placeOfItem, placesFor } from './createPlaces';

const snapshot = treeSnapshot({
  Recipes: { type: 'folder', children: { Soup: {}, Board: { type: 'whiteboard' } } },
  Guide: { type: 'folder', index: 'GuideIndex', children: { GuideIndex: {}, Setup: {} } },
  Trips: { type: 'folder', children: {} },
});
const none = { used: [], opened: [] };
const brief = (places: ReturnType<typeof placesFor>) => places.map((place) => [place.kind, place.label, place.parent ?? `page:${place.pageId}`]);

describe('placesFor', () => {
  it('offers inside a plain page (it becomes a page folder) and next to it', () => {
    const places = placesFor('/i/Soup', snapshot, none);
    expect(brief(places)).toEqual([
      ['inside', 'Inside this page', 'page:Soup'],
      ['next', 'Next to it', 'Recipes'],
    ]);
    expect(places[0]?.where).toBe('inside Soup');
    expect(places[1]?.detail).toBe('in Recipes');
  });

  it('takes the index page of a page folder for the folder', () => {
    expect(brief(placesFor('/i/GuideIndex', snapshot, none))).toEqual([
      ['inside', 'Inside this page', 'Guide'],
      ['next', 'Next to it', ''],
    ]);
  });

  it('makes things here in a drive folder, and next to an open file', () => {
    expect(brief(placesFor('/drive/f/Recipes', snapshot, none))).toEqual([['here', 'Recipes', 'Recipes']]);
    expect(brief(placesFor('/i/Board', snapshot, none))).toEqual([['next', 'Next to it', 'Recipes']]);
  });

  it('adds up to three recent places that are not shown yet', () => {
    const places = placesFor('/i/Soup', snapshot, { used: ['Recipes', 'Trips'], opened: ['Guide'] });
    expect(brief(places).slice(2)).toEqual([
      ['recent', 'Trips', 'Trips'],
      ['recent', 'GuideIndex', 'Guide'],
    ]);
  });
});

describe('placeOfItem', () => {
  it('is the folder, the folder of an index page, or inside a plain page; nothing for a file', () => {
    const byId = snapshot.byId;
    expect(byId.Trips && placeOfItem(snapshot, byId.Trips)).toMatchObject({ parent: 'Trips', label: 'Trips' });
    expect(byId.GuideIndex && placeOfItem(snapshot, byId.GuideIndex)).toMatchObject({ parent: 'Guide' });
    expect(byId.Setup && placeOfItem(snapshot, byId.Setup)).toMatchObject({ kind: 'inside', pageId: 'Setup', where: 'inside Setup' });
    expect(byId.Board && placeOfItem(snapshot, byId.Board)).toBeUndefined();
  });
});
