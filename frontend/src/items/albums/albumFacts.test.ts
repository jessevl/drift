/**
 * @file albumFacts.test.ts
 * @description The count words of albums and memories: one photo, many photos, capped counts.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { countText } from './albumFacts';

describe('countText', () => {
  it('says "1 photo" for one and "photos" otherwise', () => {
    expect(countText(1, false)).toBe('1 photo');
    expect(countText(0, false)).toBe('0 photos');
    expect(countText(214, false)).toBe('214 photos');
    expect(countText(1000, true)).toBe('1,000+ photos');
  });
});
