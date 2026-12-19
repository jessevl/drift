/**
 * @file restoreNotice.test.ts
 * @description Tests reading the restore marker from a page's meta and the banner words for a labelled or timed version.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { restoreBannerText, restoreNoticeOf } from './restoreNotice';

describe('restoreNoticeOf', () => {
  it('reads the marker and rejects other shapes', () => {
    expect(restoreNoticeOf({ restored: { at: '2026-10-18 10:00:00.000Z', by: 'u1', byName: 'Mila', version: 'Before review' } })).toEqual({
      at: '2026-10-18 10:00:00.000Z',
      by: 'u1',
      byName: 'Mila',
      version: 'Before review',
    });
    expect(restoreNoticeOf(null)).toBeNull();
    expect(restoreNoticeOf({})).toBeNull();
    expect(restoreNoticeOf({ restored: { at: 5 } })).toBeNull();
  });
});

describe('banner text', () => {
  it('puts the person in the sentence', () => {
    expect(restoreBannerText({ at: 'x', by: 'u', byName: 'Mila', version: 'Draft' })).toBe('Restored to “Draft” by Mila.');
    expect(restoreBannerText({ at: 'x', by: 'u', byName: '', version: 'Draft' })).toBe('Restored to “Draft” by someone.');
  });
});
