/**
 * @file findMatches.test.ts
 * @description The Word find card's matching: case, several matches in one paragraph, and the order replacements run in.
 */
import { describe, expect, it } from 'vitest';
import { findMatches, rangesToReplace } from './findMatches';

const paragraphs = [
  { story: 'body', paraId: 'p1', text: 'Oak worktops, oak doors' },
  { story: 'body', paraId: 'p2', text: 'No match here' },
  { story: 'body', paraId: 'p3', text: 'OAK' },
];

describe('findMatches', () => {
  it('ignores case unless asked', () => {
    expect(findMatches(paragraphs, 'oak', false)).toHaveLength(3);
    expect(findMatches(paragraphs, 'oak', true)).toHaveLength(1);
  });

  it('gives the offsets in the paragraph', () => {
    const [first, second] = findMatches(paragraphs, 'oak', false);
    expect(first?.start).toEqual({ paraId: 'p1', offset: 0 });
    expect(second?.start).toEqual({ paraId: 'p1', offset: 14 });
    expect(second?.end.offset).toBe(17);
  });

  it('finds nothing for an empty search', () => {
    expect(findMatches(paragraphs, '', false)).toEqual([]);
  });
});

describe('rangesToReplace', () => {
  it('replaces the current match alone, or all of them last first', () => {
    const matches = findMatches(paragraphs, 'oak', false);
    expect(rangesToReplace(matches, 1, false)).toEqual([matches[1]]);
    expect(rangesToReplace(matches, 0, true).map((range) => range.start.paraId)).toEqual(['p3', 'p1', 'p1']);
  });
});
