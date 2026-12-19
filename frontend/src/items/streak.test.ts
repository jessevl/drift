/**
 * @file streak.test.ts
 * @description Tests the journal rhythm: entry days from page names, the streak (with and without today's entry, broken by a gap), the seven-day strip and the newest entry.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { entryDays, entryStrip, lastEntryDay, streakOf, weekStrip } from './streak';

describe('entryStrip', () => {
  it('marks the days with an entry over the last N days, oldest first', () => {
    expect(entryStrip(new Set(['2026-10-19', '2026-10-17', '2026-10-01']), '2026-10-19', 5)).toEqual([false, false, true, false, true]);
  });
});

describe('entryDays', () => {
  it('reads dated page names and nothing else', () => {
    const days = entryDays(['2026-10-19.dpage', '2026-10-18.dpages', 'Budget.dpage', '2026-13-40.dpage', '2026-10-17.dbase']);
    expect([...days].sort()).toEqual(['2026-10-18', '2026-10-19']);
  });
});

describe('streakOf', () => {
  const days = entryDays(['2026-10-15.dpage', '2026-10-16.dpage', '2026-10-17.dpage', '2026-10-19.dpage', '2026-10-20.dpage']);

  it('counts consecutive days up to today', () => {
    expect(streakOf(days, '2026-10-20')).toBe(2);
  });

  it('runs to yesterday while today has no entry yet', () => {
    expect(streakOf(days, '2026-10-21')).toBe(2);
  });

  it('is broken by a gap and zero when yesterday is missing too', () => {
    expect(streakOf(days, '2026-10-18')).toBe(3);
    expect(streakOf(days, '2026-10-24')).toBe(0);
    expect(streakOf(new Set(), '2026-10-20')).toBe(0);
  });

  it('crosses a month end', () => {
    expect(streakOf(entryDays(['2026-09-30.dpage', '2026-10-01.dpage']), '2026-10-01')).toBe(2);
  });
});

describe('weekStrip', () => {
  it('shows the seven days ending today with written, missed and open days', () => {
    const strip = weekStrip(entryDays(['2026-10-14.dpage', '2026-10-18.dpage']), '2026-10-20');
    expect(strip.map((d) => d.date)).toEqual([14, 15, 16, 17, 18, 19, 20]);
    expect(strip.map((d) => d.state)).toEqual(['written', 'missed', 'missed', 'missed', 'written', 'missed', 'open']);
    expect(strip[6]?.letter).toBe('T');
  });

  it('marks today written once it has an entry', () => {
    expect(weekStrip(entryDays(['2026-10-20.dpage']), '2026-10-20')[6]?.state).toBe('written');
  });
});

describe('lastEntryDay', () => {
  it('is the newest day, or null', () => {
    expect(lastEntryDay(new Set(['2026-10-01', '2026-10-19', '2026-09-30']))).toBe('2026-10-19');
    expect(lastEntryDay(new Set())).toBeNull();
  });
});
