/**
 * @file parseSmartSentence.test.ts
 * @description A table of sentences and the rules they become, and the promise that no word disappears: unknown words end up in a `text contains` rule.
 */
import { describe, expect, it } from 'vitest';
import { parseSmartSentence } from './parseSmartSentence';

const folders = [
  { id: 'house0000000001', name: 'House' },
  { id: 'house0000000002', name: 'House Archive' },
];

const cases: Array<[string, { show: string[]; rules: unknown[]; scope?: unknown }]> = [
  ['pages modified in the next 14 days', { show: ['page'], rules: [{ field: 'modified', op: 'in_next', value: { n: 14, unit: 'days' } }] }],
  // The task words are plain text now: tasks are found by the views of Tasks.
  ['tasks due this week not done', { show: [], rules: [{ field: 'text', op: 'contains', value: 'tasks due this week not done' }] }],
  ['#tax 2026', { show: [], rules: [{ field: 'tag', op: 'has_any', value: ['tax'] }, { field: 'text', op: 'contains', value: '2026' }] }],
  ['pdf files modified last 30 days', { show: ['file'], rules: [{ field: 'kind', op: 'is', value: ['pdf'] }, { field: 'modified', op: 'in_last', value: { n: 30, unit: 'days' } }] }],
  ['files bigger than 100 MB not opened in 6 months', { show: ['file'], rules: [{ field: 'opened', op: 'older_than', value: { n: 6, unit: 'months' } }, { field: 'size', op: 'greater_than', value: 104857600 }] }],
  ['older than 6 months', { show: [], rules: [{ field: 'modified', op: 'older_than', value: { n: 6, unit: 'months' } }] }],
  ['starred pages', { show: ['page'], rules: [{ field: 'starred', op: 'is', value: true }] }],
  ['photos created this month', { show: ['photo'], rules: [{ field: 'created', op: 'is_this_month' }] }],
  ['files smaller than 1.5 kb', { show: ['file'], rules: [{ field: 'size', op: 'less_than', value: 1536 }] }],
  ['never opened files', { show: ['file'], rules: [{ field: 'opened', op: 'never' }] }],
  ['untagged pages', { show: ['page'], rules: [{ field: 'tag', op: 'has_no_tags' }] }],
  ['pages in House', { show: ['page'], rules: [], scope: { kind: 'folder', folder: 'house0000000001', subtree: true } }],
  ['pages in House Archive', { show: ['page'], rules: [], scope: { kind: 'folder', folder: 'house0000000002', subtree: true } }],
  ['"tax return" files', { show: ['file'], rules: [{ field: 'text', op: 'contains', value: 'tax return' }] }],
  ['invoice acme', { show: [], rules: [{ field: 'text', op: 'contains', value: 'invoice acme' }] }],
];

describe('parseSmartSentence', () => {
  it.each(cases)('%s', (sentence, want) => {
    const parsed = parseSmartSentence(sentence, { folders });
    expect(parsed.show).toEqual(want.show);
    expect(parsed.rules).toEqual(want.rules);
    expect(parsed.scope).toEqual(want.scope ?? null);
  });

  it('reports the filler words it skipped instead of dropping them silently', () => {
    const parsed = parseSmartSentence("show me all the pages that are modified today", { folders });
    expect(parsed.ignored).toEqual(['show', 'me', 'all', 'the', 'that', 'are']);
    expect(parsed.show).toEqual(['page']);
    expect(parsed.rules).toEqual([{ field: 'modified', op: 'is_today' }]);
  });

  it('keeps an unknown folder name as text', () => {
    const parsed = parseSmartSentence('pages in Garage', { folders });
    expect(parsed.scope).toBeNull();
    expect(parsed.rules).toEqual([{ field: 'text', op: 'contains', value: 'in garage' }]);
  });

  it('every word ends up somewhere', () => {
    const parsed = parseSmartSentence('quarterly budget pdf #finance banana', { folders });
    const text = parsed.rules.find((r) => r.field === 'text');
    expect(text?.value).toBe('quarterly budget banana');
    expect(parsed.rules.some((r) => r.field === 'tag')).toBe(true);
    expect(parsed.rules.some((r) => r.field === 'kind')).toBe(true);
  });
});
