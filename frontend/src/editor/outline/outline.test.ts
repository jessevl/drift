/**
 * @file outline.test.ts
 * @description Tests outline extraction (order, levels, nested text, empty headings) and the current-section pick for a scroll position.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { need } from '@/test-utils/need';
import { currentSection, outlineOf, sameOutline } from './outline';

const heading = (id: string, type: string, order: number, text: string) => ({ id, type, meta: { order }, value: [{ children: [{ text }] }] });

describe('outlineOf', () => {
  it('lists headings in document order with their levels, ignoring other blocks', () => {
    const outline = outlineOf({
      c: heading('c', 'HeadingThree', 3, 'Detail'),
      a: heading('a', 'HeadingOne', 0, 'Budget'),
      p: { id: 'p', type: 'Paragraph', meta: { order: 1 }, value: [{ children: [{ text: 'body' }] }] },
      b: heading('b', 'HeadingTwo', 2, 'Payments'),
    });
    expect(outline).toEqual([
      { blockId: 'a', level: 1, text: 'Budget' },
      { blockId: 'b', level: 2, text: 'Payments' },
      { blockId: 'c', level: 3, text: 'Detail' },
    ]);
  });

  it('joins the text of links and marks, and skips empty headings', () => {
    const outline = outlineOf({
      a: { id: 'a', type: 'HeadingTwo', meta: { order: 0 }, value: [{ children: [{ text: 'Quotes from ' }, { type: 'link', children: [{ text: 'Mila' }] }] }] },
      b: heading('b', 'HeadingTwo', 1, '   '),
    });
    expect(outline).toEqual([{ blockId: 'a', level: 2, text: 'Quotes from Mila' }]);
  });
});

describe('currentSection', () => {
  it('is the last heading at or above the reading line', () => {
    expect(currentSection([-300, -40, 120, 600], 100)).toBe(1);
    expect(currentSection([-300, -40, 120, 600], 120)).toBe(2);
  });

  it('is the first heading before any has been reached, and -1 without headings', () => {
    expect(currentSection([200, 500], 100)).toBe(0);
    expect(currentSection([], 100)).toBe(-1);
  });
});

describe('sameOutline', () => {
  it('compares ids, levels and text', () => {
    const a = [{ blockId: 'a', level: 1 as const, text: 'A' }];
    expect(sameOutline(a, [{ ...need(a[0]) }])).toBe(true);
    expect(sameOutline(a, [{ ...need(a[0]), text: 'B' }])).toBe(false);
    expect(sameOutline(a, [])).toBe(false);
  });
});
