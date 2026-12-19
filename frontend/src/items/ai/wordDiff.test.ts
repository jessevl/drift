/**
 * @file wordDiff.test.ts
 * @description The word diff behind "Rewritten by AI": the parts join back to both texts, a swap reads as out then in, and the edits turn the original into the rewrite.
 */
import { describe, expect, it } from 'vitest';
import { changesAnything, wordDiff, wordEdits, type TextEdit } from './wordDiff';

const join = (parts: ReturnType<typeof wordDiff>, without: 'in' | 'out') => parts.filter((p) => p.kind !== without).map((p) => p.text).join('');

describe('wordDiff', () => {
  it('rebuilds both texts', () => {
    const before = 'we shoud meet on tuesday to discus the the budget';
    const after = 'We should meet on Tuesday to discuss the budget.';
    const parts = wordDiff(before, after);
    expect(join(parts, 'in')).toBe(before);
    expect(join(parts, 'out')).toBe(after);
  });

  it('keeps the words that stay', () => {
    expect(wordDiff('a b c', 'a x c')).toEqual([
      { kind: 'same', text: 'a ' },
      { kind: 'out', text: 'b ' },
      { kind: 'in', text: 'x ' },
      { kind: 'same', text: 'c' },
    ]);
  });

  it('sees when nothing but spacing changed', () => {
    expect(changesAnything('a  b\n', 'a b')).toBe(false);
    expect(changesAnything('a b', 'a b.')).toBe(true);
  });
});

/** Applies edits from the last to the first, as the editor does. */
const apply = (text: string, edits: TextEdit[]) => [...edits].reverse().reduce((t, e) => t.slice(0, e.at) + e.insert + t.slice(e.at + e.remove), text);

describe('wordEdits', () => {
  it('turns the original into the rewrite', () => {
    for (const [before, after] of [
      ['we shoud meet on tuesday to discus the the budget', 'We should meet on Tuesday to discuss the budget.'],
      ['Thanks for you\'re message.  I recieved it', 'Thanks for your message. I received it.'],
      ['a b c', 'x y z'],
      ['', 'new text'],
      ['old text', ''],
    ] as const) {
      expect(apply(before, wordEdits(before, after))).toBe(after);
    }
  });

  it('touches only the words that change', () => {
    expect(wordEdits('Call Mark on fryday about it', 'Call Mark on Friday about it')).toEqual([{ at: 13, remove: 7, insert: 'Friday ' }]);
    expect(wordEdits('same text', 'same text')).toEqual([]);
  });
});
