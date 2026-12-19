/**
 * @file trashModel.test.ts
 * @description Tests the Trash's time words: days left, the expiry text, the bar's share, the order by what expires soonest and the "Leaving this week" split.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { daysLeft, elapsedShare, expiryText, sortByExpiry, trashSections } from './trashModel';

const NOW = Date.parse('2026-10-20T12:00:00Z');
const ago = (days: number): string => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ');

describe('daysLeft', () => {
  it('counts the days until 30 days after the delete, rounded up', () => {
    expect(daysLeft(ago(0), NOW)).toBe(30);
    expect(daysLeft(ago(12), NOW)).toBe(18);
    expect(daysLeft(ago(28), NOW)).toBe(2);
    expect(daysLeft(ago(29.5), NOW)).toBe(1);
  });

  it('is 0 at and past the end, and null for an unreadable time', () => {
    expect(daysLeft(ago(30), NOW)).toBe(0);
    expect(daysLeft(ago(45), NOW)).toBe(0);
    expect(daysLeft('', NOW)).toBeNull();
  });
});

describe('expiryText', () => {
  it('says "Gone in" within the week and "days left" after', () => {
    expect(expiryText(0)).toBe('Gone today');
    expect(expiryText(1)).toBe('Gone tomorrow');
    expect(expiryText(2)).toBe('Gone in 2 days');
    expect(expiryText(7)).toBe('Gone in 7 days');
    expect(expiryText(18)).toBe('18 days left');
    expect(expiryText(null)).toBe('');
  });
});

describe('elapsedShare', () => {
  it('is the share of the 30 days that has passed, kept between 0 and 1', () => {
    expect(elapsedShare(ago(15), NOW)).toBeCloseTo(0.5, 5);
    expect(elapsedShare(ago(60), NOW)).toBe(1);
    expect(elapsedShare('', NOW)).toBe(0);
  });
});

describe('sortByExpiry and trashSections', () => {
  const entries = [
    { id: 'new', deleted: ago(3) },
    { id: 'old', deleted: ago(28) },
    { id: 'mid', deleted: ago(12) },
    { id: 'unknown', deleted: '' },
  ];

  it('puts what expires soonest first and unknown times last', () => {
    expect(sortByExpiry(entries).map((e) => e.id)).toEqual(['old', 'mid', 'new', 'unknown']);
  });

  it('splits "Leaving this week" from "Later", dropping an empty section', () => {
    const sections = trashSections(entries, NOW);
    expect(sections.map((s) => [s.label, s.entries.map((e) => e.id)])).toEqual([
      ['Leaving this week', ['old']],
      ['Later', ['mid', 'new', 'unknown']],
    ]);
    expect(trashSections([entries[0] as (typeof entries)[number]], NOW).map((s) => s.id)).toEqual(['later']);
    expect(trashSections([], NOW)).toEqual([]);
  });
});
