/**
 * @file excerpt.test.ts
 * @description excerptBody: the title at the start of an excerpt is dropped, nothing else is.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { excerptBody } from './excerpt';

const page = (name: string, excerpt: string) => ({ name, type: 'page' as const, excerpt });

describe('excerptBody', () => {
  it('drops a leading repeat of the title, ignoring case', () => {
    expect(excerptBody(page('Everything is a file.dpage', 'Everything is a file A page ends in .dpage'))).toBe('A page ends in .dpage');
    expect(excerptBody(page('budget.dpage', 'Budget Running total'))).toBe('Running total');
  });

  it('keeps an excerpt that only starts with the same letters', () => {
    expect(excerptBody(page('Budget.dpage', 'Budgeting for the year'))).toBe('Budgeting for the year');
  });

  it('keeps an excerpt that does not start with the title, and trims', () => {
    expect(excerptBody(page('Budget.dpage', '  Running total '))).toBe('Running total');
  });

  it('is empty when the excerpt was the title alone', () => {
    expect(excerptBody(page('Budget.dpage', 'Budget'))).toBe('');
  });
});
