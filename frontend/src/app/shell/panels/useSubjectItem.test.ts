/**
 * @file useSubjectItem.test.ts
 * @description Tests which item the side panel is about on item routes and elsewhere.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { subjectIdFor } from './useSubjectItem';

describe('subjectIdFor', () => {
  it('prefers the open item over a leftover selection', () => {
    expect(subjectIdFor('/i/abc', 'old')).toBe('abc');
  });
  it('uses the selection in listings', () => {
    expect(subjectIdFor('/drive', 'sel')).toBe('sel');
    expect(subjectIdFor('/drive', null)).toBeNull();
  });
});
