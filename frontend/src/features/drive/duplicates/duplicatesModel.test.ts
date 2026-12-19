/**
 * @file duplicatesModel.test.ts
 * @description Tests the words of the Duplicates view.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { copyExtra, copyFacts, formatName, momentLabel, shotsTitle, statusLine } from './duplicatesModel';
import { makeItem } from '@/test-utils/items';

describe('duplicatesModel', () => {
  it('names formats and facts', () => {
    expect(formatName('image/heic')).toBe('HEIC');
    expect(formatName('image/x-canon-cr2')).toBe('CANON-CR2');
    expect(copyFacts(makeItem({ id: 'a', mime: 'image/heic', size: 2_900_000, meta: { width: 4032, height: 3024 } }))).toBe('4032 × 3024 · HEIC · 2.8 MB');
    expect(copyFacts(makeItem({ id: 'b', mime: 'image/png', size: 0 }))).toBe('PNG');
  });

  it('says what a copy has or lacks', () => {
    expect(copyExtra({ pixels: 1, favorite: true, albums: 2, date: true, gps: true })).toBe('In 2 albums · Favorite');
    expect(copyExtra({ pixels: 1, favorite: false, albums: 0, date: false, gps: false })).toBe('No date or place');
    expect(copyExtra({ pixels: 1, favorite: false, albums: 0, date: true, gps: false })).toBe('No place');
    expect(copyExtra({ pixels: 1, favorite: false, albums: 0, date: true, gps: true })).toBe('');
    expect(copyExtra(undefined)).toBe('');
  });

  it('titles a similar group by its span', () => {
    const at = (s: string) => ({ takenAt: s, takenLocal: s });
    expect(shotsTitle([at('2026-11-08 14:02:00.000Z'), at('2026-11-08 14:02:04.000Z'), at('2026-11-08 14:02:01.000Z')])).toBe('3 shots in 4 seconds');
    expect(momentLabel('2026-11-08 14:02:00.000Z')).toBe('Sunday 8 November, 14:02');
  });

  it('writes the status line', () => {
    const summary = { identical: { groups: 4, bytes: 0 }, same: { groups: 19, bytes: 1_500_000_000 }, similar: { groups: 8, bytes: 800_000_000 }, capped: false };
    expect(statusLine(summary)).toBe('31 groups · 2.1 GB can be freed');
    expect(statusLine({ ...summary, same: { groups: 0, bytes: 0 }, similar: { groups: 0, bytes: 0 }, identical: { groups: 1, bytes: 0 } })).toBe('1 group');
    expect(statusLine(summary, 'identical')).toBe('31 groups');
    expect(statusLine(summary, 'similar')).toBe('31 groups · 2.1 GB can be freed');
    expect(statusLine(null)).toBeNull();
  });
});
