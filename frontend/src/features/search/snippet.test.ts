/**
 * @file snippet.test.ts
 * @description Tests snippet parsing: hits become highlighted pieces, entities are decoded, and markup in the text stays text.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { highlightWords, parseSnippet } from './snippet';

describe('parseSnippet', () => {
  it('marks the hits', () => {
    expect(parseSnippet('… the <mark>invoice</mark> is due')).toEqual([
      { text: '… the ', hit: false },
      { text: 'invoice', hit: true },
      { text: ' is due', hit: false },
    ]);
  });

  it('decodes entities and keeps escaped markup as text', () => {
    expect(parseSnippet('&lt;script&gt;alert(1)&lt;/script&gt; <mark>a</mark> &amp; b')).toEqual([
      { text: '<script>alert(1)</script> ', hit: false },
      { text: 'a', hit: true },
      { text: ' & b', hit: false },
    ]);
  });
});

describe('highlightWords', () => {
  it('marks case-insensitive matches of every word', () => {
    expect(highlightWords('Invoice-2026.pdf', 'voice')).toEqual([
      { text: 'In', hit: false },
      { text: 'voice', hit: true },
      { text: '-2026.pdf', hit: false },
    ]);
  });

  it('treats regex characters in the query as text', () => {
    expect(highlightWords('a+b', 'a+')).toEqual([
      { text: 'a+', hit: true },
      { text: 'b', hit: false },
    ]);
  });
});
