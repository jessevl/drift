/**
 * @file searchToSmartDoc.test.ts
 * @description A table of searches and the smart folder rules they become, and the default names.
 */
import { describe, expect, it } from 'vitest';
import { searchToSmartDoc, smartNameOf } from './searchToSmartDoc';

describe('searchToSmartDoc', () => {
  it('turns free text into a text rule and #tags into a tag rule', () => {
    const doc = searchToSmartDoc({ query: '#tax 2026', filters: {} });
    expect(doc.show).toEqual([]);
    expect(doc.root).toEqual({ op: 'all', rules: [{ field: 'text', op: 'contains', value: '2026' }, { field: 'tag', op: 'has_any', value: ['tax'] }] });
  });

  it('turns the chips into rules', () => {
    const doc = searchToSmartDoc({ query: '', filters: { kinds: ['pdf', 'image'], people: ['u1'], modified: 'month' }, scope: 'fold1' });
    expect(doc.show).toEqual(['file']);
    expect(doc.root.rules).toEqual([
      { field: 'kind', op: 'is', value: ['pdf', 'image'] },
      { field: 'person', op: 'modified_by', value: ['u1'] },
      { field: 'modified', op: 'in_last', value: { n: 30, unit: 'days' } },
      { field: 'location', op: 'in', value: { folder: 'fold1', subtree: true } },
    ]);
  });

  it('shows pages and folders for those kinds', () => {
    expect(searchToSmartDoc({ query: 'plan', filters: { kinds: ['page', 'folder'] } }).show).toEqual(['page', 'folder']);
  });

  it('keeps today as its own operator and ignores "any time"', () => {
    expect(searchToSmartDoc({ query: '', filters: { modified: 'today' } }).root.rules).toEqual([{ field: 'modified', op: 'is_today' }]);
    expect(searchToSmartDoc({ query: '', filters: { modified: 'any' } }).root.rules).toEqual([]);
  });

  it('merges chip tags with #tags without repeats', () => {
    expect(searchToSmartDoc({ query: '#tax', filters: { tags: ['tax', 'home'] } }).root.rules).toEqual([{ field: 'tag', op: 'has_any', value: ['tax', 'home'] }]);
  });
});

describe('smartNameOf', () => {
  it.each([
    [{ query: '#tax', filters: {} }, 'Everything tax'],
    [{ query: 'invoice 2026', filters: {} }, 'Everything invoice 2026'],
    [{ query: '', filters: { kinds: ['pdf' as const] } }, 'Pdf files'],
    [{ query: 'plan', filters: { kinds: ['pdf' as const] } }, 'Pdf files plan'],
    [{ query: '', filters: {} }, 'Saved search'],
  ])('%j is %s', (input, name) => {
    expect(smartNameOf(input)).toBe(name);
  });
});
