/**
 * @file sentence.test.ts
 * @description The rule sentence against the fixtures shared with the Go implementation (shared/smart-sentences.json), plus the document reader.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptySmartDoc, readSmartDoc } from '@/items/smartDoc';
import { formatSize, smartSentence } from './sentence';

interface Fixture {
  name: string;
  doc: unknown;
  names: { folders?: Record<string, string>; users?: Record<string, string> };
  sentence: string;
}

const fixtures = JSON.parse(readFileSync(resolve(process.cwd(), '../shared/smart-sentences.json'), 'utf8')) as Fixture[];

describe('smartSentence', () => {
  it('has at least twenty shared fixtures', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(20);
  });

  it.each(fixtures.map((f) => [f.name, f] as const))('%s', (_name, fixture) => {
    const doc = readSmartDoc(fixture.doc);
    expect(doc).not.toBeNull();
    if (!doc) return;
    const sentence = smartSentence(doc, {
      folder: (id) => fixture.names.folders?.[id] ?? '',
      user: (id) => fixture.names.users?.[id] ?? '',
    });
    expect(sentence).toBe(fixture.sentence);
  });
});

describe('formatSize', () => {
  it.each([
    [0, '0 B'],
    [1, '1 B'],
    [1023, '1023 B'],
    [1024, '1.0 KB'],
    [1536, '1.5 KB'],
    [10240, '10 KB'],
    [104857600, '100 MB'],
    [1099511627776, '1.0 TB'],
  ])('%d is %s', (bytes, text) => {
    expect(formatSize(bytes)).toBe(text);
  });
});

describe('readSmartDoc', () => {
  it('reads the empty document back unchanged', () => {
    const doc = emptySmartDoc();
    expect(readSmartDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it.each([
    ['not an object', 'rules'],
    ['a wrong version', { ...emptySmartDoc(), version: 2 }],
    ['an unknown kind to show', { ...emptySmartDoc(), show: ['email'] }],
    ['a root that is a rule', { ...emptySmartDoc(), root: { field: 'due', op: 'is_today' } }],
    ['an unknown sort', { ...emptySmartDoc(), display: { ...emptySmartDoc().display, sortBy: 'colour' } }],
    ['a folder scope without a folder', { ...emptySmartDoc(), scope: { kind: 'folder' } }],
  ])('refuses %s', (_name, raw) => {
    expect(readSmartDoc(raw)).toBeNull();
  });

  it('keeps rules it does not know, so the server can refuse them', () => {
    const raw = { ...emptySmartDoc(), root: { op: 'all', rules: [{ field: 'future', op: 'maybe', value: 3 }] } };
    expect(readSmartDoc(raw)?.root.rules).toEqual([{ field: 'future', op: 'maybe', value: 3 }]);
  });
});
