/**
 * @file largeTitle.test.ts
 * @description Tests the pure part of the phone large title: which paths get one and its subtitle.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { largeTitleFor } from './largeTitle';

describe('largeTitleFor', () => {
  it('names a drive folder and counts its items', () => {
    expect(largeTitleFor('/drive/f/abc', 'Renovation', 9)).toEqual({ title: 'Renovation', subtitle: '9 items' });
    expect(largeTitleFor('/drive/f/abc', 'Renovation', 1)?.subtitle).toBe('1 item');
  });

  it('titles the drive root and leaves the subtitle out while the count is unknown', () => {
    expect(largeTitleFor('/drive', undefined, undefined)).toEqual({ title: 'Drive', subtitle: '' });
  });

  it('gives a section landing none, since the bar already names it', () => {
    for (const path of ['/pages', '/tasks', '/drive/photos', '/whiteboards', '/bases', '/bases/']) {
      expect(largeTitleFor(path, undefined, undefined)).toBeNull();
    }
  });

  it('gives nothing to other views or to a folder that has not loaded', () => {
    expect(largeTitleFor('/tasks/today', 'Today', 3)).toBeNull();
    expect(largeTitleFor('/drive/f/abc', undefined, 3)).toBeNull();
    expect(largeTitleFor('/', undefined, 3)).toBeNull();
  });
});
