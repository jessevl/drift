/**
 * @file quickRows.test.tsx
 * @description Tests the Drive root and Pages home rows and the Recent/Starred/Shared rows: their routes and that they are current only on those routes.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { driveHomeRow, driveRootRow, pagesHomeRow, sharedQuickRows, starredPageRows } from './quickRows';

describe('quick root rows', () => {
  it('leads the Drive pane with a link to Home', () => {
    expect(driveHomeRow('/')).toMatchObject({ label: 'Home', href: '/', current: true });
    expect(driveHomeRow('/drive').current).toBe(false);
  });

  it('lists Recent, Starred and Shared and marks only the current route', () => {
    const rows = sharedQuickRows('/drive/starred');
    expect(rows.map((r) => [r.label, r.href, r.current])).toEqual([
      ['Recent', '/drive/recent', false],
      ['Starred', '/drive/starred', true],
      ['Shared', '/drive/shared', false],
    ]);
  });

  it('links the Drive root and is current only there', () => {
    expect(driveRootRow('/drive')).toMatchObject({ label: 'My Drive', href: '/drive', current: true });
    // Dropping on it moves to the workspace root.
    expect(driveRootRow('/drive').drop).toMatchObject({ id: '', container: null });
    expect(driveRootRow('/drive/').current).toBe(true);
    expect(driveRootRow('/drive/recent').current).toBe(false);
    // The root's item count comes from the workspace; an empty root shows none.
    expect(driveRootRow('/drive', 'My Drive', 12).count).toBe(12);
    expect(driveRootRow('/drive', 'My Drive', 0)).not.toHaveProperty('count');
    expect(driveRootRow('/pages').current).toBe(false);
  });

  it('links the Pages home and is current only there', () => {
    expect(pagesHomeRow('/pages')).toMatchObject({ label: 'Home', href: '/pages', current: true });
    expect(pagesHomeRow('/pages/today').current).toBe(false);
    expect(pagesHomeRow('/drive').current).toBe(false);
  });

  it('lists starred pages as rows that open the page and mark the current one', () => {
    const snapshot = treeSnapshot({ Alpha: {}, Beta: {} });
    const pages = Object.values(snapshot.byId);
    const rows = starredPageRows(pages, 'Beta');
    expect(rows.map((r) => [r.label, r.href, r.current])).toEqual([
      ['Alpha.dpage', '/i/Alpha', false],
      ['Beta.dpage', '/i/Beta', true],
    ]);
  });
});
