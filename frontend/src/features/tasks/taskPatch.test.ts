/**
 * @file taskPatch.test.ts
 * @description Tests the rules between task fields: the repeat follows the due date, and a new list drops the section.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { normalizePatch } from './taskPatch';
import type { RecurrencePattern } from './types';

const weekly: RecurrencePattern = { type: 'weekly', interval: 1, endType: 'never', anchorDate: '2026-10-09' };

describe('normalizePatch', () => {
  it('moves the anchor of a repeat to a new due date', () => {
    expect(normalizePatch({ list: 'a', dueDate: '2026-10-09', recurrence: weekly }, { dueDate: '2026-10-12' })).toEqual({
      dueDate: '2026-10-12',
      recurrence: { ...weekly, anchorDate: '2026-10-12' },
    });
  });

  it('clears the repeat with the date', () => {
    expect(normalizePatch({ list: 'a', dueDate: '2026-10-09', recurrence: weekly }, { dueDate: undefined })).toEqual({ dueDate: undefined, recurrence: undefined });
  });

  it('anchors a repeat set in the same patch to the date it sets', () => {
    expect(normalizePatch({ list: 'a' }, { dueDate: '2026-10-12', recurrence: weekly }).recurrence?.anchorDate).toBe('2026-10-12');
  });

  it('leaves a patch without a date alone', () => {
    expect(normalizePatch({ list: 'a', dueDate: '2026-10-09', recurrence: weekly }, { title: 'x' })).toEqual({ title: 'x' });
  });

  it('drops the section when the list changes, unless the patch sets one', () => {
    expect(normalizePatch({ list: 'a', sectionId: 's1' }, { list: 'b' })).toEqual({ list: 'b', sectionId: undefined });
    expect(normalizePatch({ list: 'a', sectionId: 's1' }, { list: 'b', sectionId: 's2' })).toEqual({ list: 'b', sectionId: 's2' });
    expect(normalizePatch({ list: 'a', sectionId: 's1' }, { list: 'a' })).toEqual({ list: 'a' });
  });
});
