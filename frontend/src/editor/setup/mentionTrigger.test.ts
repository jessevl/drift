/**
 * @file mentionTrigger.test.ts
 * @description Where an `@` or `[[` link is being typed, and what is typed after it.
 */
import { describe, expect, it } from 'vitest';
import { findMentionTrigger, givesUp } from './mentionTrigger';

describe('findMentionTrigger', () => {
  it('finds an @ at the start and after a space, with the typed text', () => {
    expect(findMentionTrigger('@')).toEqual({ start: 0, query: '', kind: 'at' });
    expect(findMentionTrigger('See @Quo')).toEqual({ start: 4, query: 'Quo', kind: 'at' });
    expect(findMentionTrigger('(@a')).toEqual({ start: 1, query: 'a', kind: 'at' });
  });
  it('ignores an e-mail address', () => {
    expect(findMentionTrigger('me@home.nl')).toBeNull();
  });
  it('lets an @ hold single spaces (a name of several words), and ends it at two spaces in a row, a leading space or 60 characters', () => {
    expect(findMentionTrigger('See @Home network')).toEqual({ start: 4, query: 'Home network', kind: 'at' });
    expect(findMentionTrigger('See @Home ')).toEqual({ start: 4, query: 'Home ', kind: 'at' });
    expect(findMentionTrigger('See @Home  ')).toBeNull();
    expect(findMentionTrigger('See @ Home')).toBeNull();
    expect(findMentionTrigger(`@${'a'.repeat(61)}`)).toBeNull();
  });
  it('lets [[ hold spaces until it is closed', () => {
    expect(findMentionTrigger('See [[Trip to')).toEqual({ start: 4, query: 'Trip to', kind: 'brackets' });
    expect(findMentionTrigger('See [[Trip]]')).toBeNull();
  });
  it('takes the later of the two', () => {
    expect(findMentionTrigger('@a [[b')).toEqual({ start: 3, query: 'b', kind: 'brackets' });
  });
});

describe('givesUp', () => {
  it('keeps the list while a word is being typed, and closes it once a whole word has gone without a match', () => {
    expect(givesUp('Quotes f', 'Quotes ')).toBe(false);
    expect(givesUp('Quotes fo', 'Quotes')).toBe(false);
    expect(givesUp('Quotes for ', 'Quotes ')).toBe(true);
    expect(givesUp('zz', '')).toBe(false);
    expect(givesUp('zz top', '')).toBe(true);
  });
});
