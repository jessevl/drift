/**
 * @file findInPage.test.ts
 * @description Tests the page find: matches are found case-insensitively in document order, per text run, without changing the DOM, and a one-letter query is capped.
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { findRanges } from './findInPage';

const root = (html: string): HTMLElement => {
  const element = document.createElement('div');
  element.innerHTML = html;
  document.body.append(element);
  return element;
};

describe('findRanges', () => {
  it('finds every match, ignoring case, in document order', () => {
    const area = root('<p>The slow web</p><p>SLOW and slowly <b>Slow</b></p>');
    const ranges = findRanges(area, 'slow');
    expect(ranges.map((r) => r.toString())).toEqual(['slow', 'SLOW', 'slow', 'Slow']);
    expect(area.innerHTML).toBe('<p>The slow web</p><p>SLOW and slowly <b>Slow</b></p>');
  });

  it('finds nothing for an empty or blank query', () => {
    const area = root('<p>text</p>');
    expect(findRanges(area, '')).toEqual([]);
    expect(findRanges(area, '  ')).toEqual([]);
  });

  it('does not overlap matches and stops at the limit', () => {
    const area = root('<p>aaaa</p>');
    expect(findRanges(area, 'aa')).toHaveLength(2);
    expect(findRanges(root(`<p>${'a '.repeat(50)}</p>`), 'a', 10)).toHaveLength(10);
  });
});
