/**
 * @file listedItem.test.ts
 * @description Tests finding an item in the drive's listings: a row of a richer listing wins over the drive pane's compact row, and a compact row (no thumbnails, no meta) is completed from the item fetched in full of the same version. Regression test for the Info panel's and Quick Look's People photo staying grey.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { listingKey } from '../driveStore';
import { completedRow, listedItem } from './listedItem';

const SORT = { by: 'name', dir: 'asc' } as const;
const PANE = listingKey('', SORT, { shape: 'compact' });
const TABLE = listingKey('', SORT, { shape: 'tiles' });

const full = makeItem({ id: 'p1', type: 'file', name: 'beach.jpg', mime: 'image/jpeg', currentVersion: 'v1', thumbs: { m: 'abc' }, thumbHash: 'hash', meta: { width: 1600, height: 1000 } });
const compact = { ...full, name: 'beach (renamed).jpg', thumbs: null, thumbHash: '', meta: null };

describe('listedItem', () => {
  it('prefers a row of a richer listing to the pane’s compact row, whichever was listed first', () => {
    const found = listedItem({ [PANE]: { rows: [compact] }, [TABLE]: { rows: [full] } }, 'p1', undefined);
    expect(found).toEqual({ item: full, complete: true });
  });

  it('completes a compact row from the full copy and keeps the row’s fresher name', () => {
    const found = listedItem({ [PANE]: { rows: [compact] } }, 'p1', full);
    expect(found?.complete).toBe(true);
    expect(found?.item).toMatchObject({ name: 'beach (renamed).jpg', thumbs: { m: 'abc' }, thumbHash: 'hash', meta: { width: 1600, height: 1000 } });
  });

  it('marks a compact row alone as incomplete, so the full item is fetched', () => {
    expect(listedItem({ [PANE]: { rows: [compact] } }, 'p1', undefined)).toEqual({ item: compact, complete: false });
  });

  it('does not take thumbnails from another version', () => {
    expect(completedRow(compact, { ...full, currentVersion: 'v0' })).toBeNull();
    expect(listedItem({ [PANE]: { rows: [compact] } }, 'p1', { ...full, currentVersion: 'v0' })?.complete).toBe(false);
  });

  it('falls back to the full copy, and to nothing', () => {
    expect(listedItem({}, 'p1', full)).toEqual({ item: full, complete: true });
    expect(listedItem({ [TABLE]: { rows: [] } }, 'p1', undefined)).toBeUndefined();
  });
});
