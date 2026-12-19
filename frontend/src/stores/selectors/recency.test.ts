/**
 * @file recency.test.ts
 * @description Tests the recency grouping of the Visual mode: the bucket of a change time (local days), group order, order inside a group and bad dates.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { groupByRecency, recencyBucket } from './recency';

// Tuesday 20 October 2026, noon local time.
const NOW = new Date(2026, 9, 20, 12, 0, 0).getTime();
const at = (month: number, day: number, hour = 9): string => new Date(2026, month, day, hour).toISOString();

describe('recencyBucket', () => {
  it('splits the last days into Today, Yesterday and This week', () => {
    expect(recencyBucket(at(9, 20, 0), NOW).id).toBe('today');
    expect(recencyBucket(at(9, 19, 23), NOW).id).toBe('yesterday');
    expect(recencyBucket(at(9, 18), NOW).id).toBe('week');
    expect(recencyBucket(at(9, 14), NOW).id).toBe('week');
    expect(recencyBucket(at(9, 13), NOW).id).toBe('month');
  });

  it('counts calendar months and years', () => {
    expect(recencyBucket(at(9, 2), NOW).label).toBe('This month');
    expect(recencyBucket(at(8, 30), NOW).label).toBe('Last month');
    expect(recencyBucket(at(2, 1), NOW).label).toBe('Earlier this year');
    expect(recencyBucket(new Date(2025, 5, 1).toISOString(), NOW)).toMatchObject({ id: 'y2025', label: '2025' });
  });

  it('puts an unreadable date in Earlier', () => {
    expect(recencyBucket('', NOW).id).toBe('earlier');
  });
});

describe('groupByRecency', () => {
  it('returns newest groups first and keeps the order inside a group', () => {
    const items = [
      makeItem({ id: 'old', updated: at(1, 3) }),
      makeItem({ id: 'b', updated: at(9, 20, 8) }),
      makeItem({ id: 'week', updated: at(9, 16) }),
      makeItem({ id: 'a', updated: at(9, 20, 10) }),
    ];
    const groups = groupByRecency(items, NOW);
    expect(groups.map((g) => g.label)).toEqual(['Today', 'This week', 'Earlier this year']);
    expect(groups[0]?.items.map((i) => i.id)).toEqual(['b', 'a']);
  });

  it('is empty for no items', () => {
    expect(groupByRecency([], NOW)).toEqual([]);
  });
});
