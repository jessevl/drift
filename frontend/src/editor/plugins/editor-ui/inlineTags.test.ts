/**
 * @file inlineTags.test.ts
 * @description Tests the rules of the inline #tag picker: where a tag trigger is, which tags it offers and when the typed text can become a new tag.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { canCreateTag, findTagTrigger, normalizeTag, tagOptions } from './inlineTags';

describe('findTagTrigger', () => {
  it('finds a # at the start of the text or after a space, with what follows it', () => {
    expect(findTagTrigger('#')).toEqual({ start: 0, query: '' });
    expect(findTagTrigger('plan the #gard')).toEqual({ start: 9, query: 'gard' });
  });

  it('ignores a # inside a word, a ## heading shortcut and a finished tag', () => {
    expect(findTagTrigger('page#2')).toBeNull();
    expect(findTagTrigger('##')).toBeNull();
    expect(findTagTrigger('#garden and more')).toBeNull();
    expect(findTagTrigger('no hash here')).toBeNull();
  });
});

describe('tagOptions', () => {
  const known = ['Garden', 'garden', 'Recipes', 'Work', '#Travel'];

  it('lists each tag once, without the ones the page has, filtered by what is typed', () => {
    expect(tagOptions(known, ['work'], '')).toEqual(['Garden', 'Recipes', 'Travel']);
    expect(tagOptions(known, [], 'gar')).toEqual(['Garden']);
    expect(tagOptions(known, [], 'zzz')).toEqual([]);
  });
});

describe('canCreateTag', () => {
  it('offers a new tag only for text neither the page nor the workspace has', () => {
    expect(canCreateTag(['Garden'], ['Work'], 'Soil')).toBe(true);
    expect(canCreateTag(['Garden'], ['Work'], 'garden')).toBe(false);
    expect(canCreateTag(['Garden'], ['Work'], '#work')).toBe(false);
    expect(canCreateTag([], [], '  ')).toBe(false);
  });
});

describe('normalizeTag', () => {
  it('drops hashes and collapses spaces', () => {
    expect(normalizeTag('  ##big   plans ')).toBe('big plans');
  });
});
