/**
 * @file statusText.test.ts
 * @description Tests the status line's text per view: which paths report their own status, plain counts, an empty Trash, and the landing counts.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { countText, landingText, reportsOwnStatus, trashText } from './statusText';

describe('reportsOwnStatus', () => {
  it.each(['/drive/trash', '/drive/activity', '/drive/duplicates', '/drive/shared', '/drive/recent', '/drive/starred', '/drive/smart', '/drive/photos/albums', '/tasks/today', '/pages', '/whiteboards', '/bases'])('%s', (path) => {
    expect(reportsOwnStatus(path)).toBe(true);
  });
  it.each(['/', '/drive', '/drive/f/abc', '/i/abc'])('%s is not a system view', (path) => {
    expect(reportsOwnStatus(path)).toBe(false);
  });
});

describe('texts', () => {
  it('counts with the right noun and a plus when more exist', () => {
    expect(countText(1, 'result', 'results')).toBe('1 result');
    expect(countText(12, 'result', 'results')).toBe('12 results');
    expect(countText(30, 'event', 'events', true)).toBe('30+ events');
  });

  it('says an empty trash is empty and a full one its items and size', () => {
    expect(trashText(0, 0, false)).toBe('Trash is empty');
    expect(trashText(3, 2048, false)).toBe('3 items · 2.0 KB');
  });

  it('counts the items of a landing and nothing for other paths', () => {
    const snapshot = treeSnapshot({ a: { type: 'whiteboard' }, b: { type: 'whiteboard' }, c: { type: 'page' } });
    expect(landingText('/whiteboards', snapshot)).toBe('2 boards');
    expect(landingText('/pages', snapshot)).toBe('1 page');
    expect(landingText('/bases', snapshot)).toBe('0 bases');
    expect(landingText('/drive', snapshot)).toBeNull();
  });
});
