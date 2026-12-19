/**
 * @vitest-environment jsdom
 * @file lastSection.test.ts
 * @description Tests the per-list memory of the section quick add used last: kept per list, across sessions (localStorage), and left alone by a task with no section.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { forgetSection, forgetSections, lastSectionOf, rememberSection } from './lastSection';

beforeEach(forgetSections);

describe('lastSection', () => {
  it('remembers the section per list and ignores a task with none', () => {
    rememberSection('groceries', 'produce');
    rememberSection('groceries', undefined);
    rememberSection('chores', 'kitchen');
    expect(lastSectionOf('groceries')).toBe('produce');
    expect(lastSectionOf('chores')).toBe('kitchen');
    expect(lastSectionOf(undefined)).toBeUndefined();
  });

  it('forgets one list on purpose ("No section") and keeps the others', () => {
    rememberSection('groceries', 'produce');
    rememberSection('chores', 'kitchen');
    forgetSection('groceries');
    expect(lastSectionOf('groceries')).toBeUndefined();
    expect(lastSectionOf('chores')).toBe('kitchen');
  });

  it('is empty for a list nothing was quick-added to, so the task lands in "No section"', () => {
    expect(lastSectionOf('groceries')).toBeUndefined();
  });

  it('survives a new session (the memory is in localStorage) and a corrupt value', () => {
    rememberSection('groceries', 'dairy');
    expect(JSON.parse(localStorage.getItem('drift-quick-add-sections') ?? '{}')).toEqual({ groceries: 'dairy' });
    localStorage.setItem('drift-quick-add-sections', '{not json');
    expect(lastSectionOf('groceries')).toBeUndefined();
  });
});
