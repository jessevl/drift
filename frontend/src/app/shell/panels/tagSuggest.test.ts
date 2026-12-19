/**
 * @file tagSuggest.test.ts
 * @description Tests the tag field's decisions: usage counts, substring matches with the match marked, recent tags, and when Create applies.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { canCreateTag, matchTags, recentTags, tagUsage } from './tagSuggest';

const items = [
  { tags: ['garden', 'summer'], updated: '2026-10-01' },
  { tags: ['garden', 'garage'], updated: '2026-10-05' },
  { tags: ['vegetable garden'], updated: '2026-10-03' },
  { tags: null, updated: '2026-10-09' },
];
const usage = tagUsage(items);

describe('tagSuggest', () => {
  it('counts uses and remembers the last one', () => {
    expect(usage.find((use) => use.tag === 'garden')).toMatchObject({ count: 2, last: '2026-10-05' });
  });

  it('matches by substring, prefixes first, then the more used, and marks the match', () => {
    const matches = matchTags(usage, 'gar', []);
    expect(matches.map((match) => match.tag)).toEqual(['garden', 'garage', 'vegetable garden']);
    expect(matches[0]?.parts).toEqual(['', 'gar', 'den']);
    expect(matches[2]?.parts).toEqual(['vegetable ', 'gar', 'den']);
  });

  it('leaves out tags the item already has, ignoring case', () => {
    expect(matchTags(usage, 'gar', ['Garden']).map((match) => match.tag)).toEqual(['garage', 'vegetable garden']);
  });

  it('offers the most recently used tags before typing', () => {
    expect(recentTags(usage, ['summer'], 2)).toEqual(['garden', 'garage']);
  });

  it('offers Create only for a name nothing has', () => {
    expect(canCreateTag(usage, 'gar', [])).toBe(true);
    expect(canCreateTag(usage, 'Garden', [])).toBe(false);
    expect(canCreateTag(usage, 'new one', ['New one'])).toBe(false);
    expect(canCreateTag(usage, '  ', [])).toBe(false);
  });
});
