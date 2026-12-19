/**
 * @file docMerge.test.ts
 * @description Tests for merging a server document into the device's, per item type. Covers:
 * blocks the server did not change cannot beat newer local edits, server deletions are not undone, and the server's
 * document becomes the sync base.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { PageBlock } from '../blockMerge';
import type { HLCTimestamp } from '../crdt';
import type { OfflineDoc } from '../offlineDb';
import { docsEqual, isDocPending, mergeServerDoc } from './docMerge';

const hlc = (ts: number, node = 'local'): HLCTimestamp => ({ ts, counter: 0, node });
const para = (id: string, text: string, order = 0): PageBlock => ({ id, type: 'Paragraph', meta: { order, depth: 0 }, value: [{ text }] });
const page = (...blocks: PageBlock[]) => JSON.stringify(Object.fromEntries(blocks.map((b) => [b.id, b])));
const SERVER_UPDATED = '2026-01-02 00:00:00.000Z';

function row(doc: string | null, lastSyncedDoc: string | null, blockHLCs: Record<string, HLCTimestamp> = {}, deletedBlocks: Record<string, HLCTimestamp> = {}): OfflineDoc {
  return { id: 'i1', workspace: 'w', doc, lastSyncedDoc, blockHLCs, deletedBlocks, fetchedAt: 1 };
}

function merge(type: 'page' | 'whiteboard' | 'tasks' | 'base', local: OfflineDoc | undefined, serverDoc: string | null, localDocHLC?: HLCTimestamp) {
  return mergeServerDoc({ type, id: 'i1', workspace: 'w', row: local, serverDoc, serverUpdated: SERVER_UPDATED, hlc: hlc(Date.parse('2026-01-03T00:00:00Z')), fetchedAt: 99, localDocHLC });
}

// The local edits happen long before the server's save time, as in a long offline session.
const T_EDIT = Date.parse('2026-01-01T12:00:00Z');

describe('docsEqual / isDocPending', () => {
  it('compares values, not key order', () => {
    expect(docsEqual('{"a":1,"b":{"c":2}}', '{"b":{"c":2},"a":1}')).toBe(true);
    expect(docsEqual('{"a":1}', '{"a":2}')).toBe(false);
    expect(docsEqual(null, null)).toBe(true);
    expect(docsEqual('{}', null)).toBe(false);
  });

  it('is pending when the document differs from the last synced one', () => {
    expect(isDocPending(row('{"a":1}', '{"a":1}'))).toBe(false);
    expect(isDocPending(row('{"a":2}', '{"a":1}'))).toBe(true);
    expect(isDocPending(row(null, null))).toBe(false);
    expect(isDocPending(undefined)).toBe(false);
  });
});

describe('mergeServerDoc: pages', () => {
  const base = page(para('a', 'old a'), para('b', 'old b', 1), para('c', 'old c', 2));

  it('keeps a local edit of one block and a server edit of another', () => {
    const local = row(page(para('a', 'local a'), para('b', 'old b', 1), para('c', 'old c', 2)), base, { a: hlc(T_EDIT), b: hlc(1), c: hlc(1) });
    const server = page(para('a', 'old a'), para('b', 'server b', 1), para('c', 'old c', 2));
    const result = merge('page', local, server);

    const doc = JSON.parse(result.row.doc ?? '{}') as Record<string, PageBlock>;
    expect(JSON.stringify(doc.a)).toContain('local a');
    expect(JSON.stringify(doc.b)).toContain('server b');
    expect(result.pending).toBe(true);
    expect(result.row.lastSyncedDoc).toBe(server); // the server's document is the new base
  });

  it('lets a server deletion stand when the block was not edited here', () => {
    const local = row(base, base, { a: hlc(1), b: hlc(1), c: hlc(1) });
    const server = page(para('a', 'old a'), para('b', 'old b', 1)); // c deleted
    const result = merge('page', local, server);
    expect(Object.keys(JSON.parse(result.row.doc ?? '{}') as object)).toEqual(['a', 'b']);
    expect(result.pending).toBe(false);
  });

  it('keeps a local edit of a block the server deleted when the edit is newer', () => {
    const local = row(page(para('a', 'old a'), para('b', 'old b', 1), para('c', 'edited c', 2)), base, { a: hlc(1), b: hlc(1), c: hlc(Date.parse('2026-01-05T00:00:00Z')) });
    const server = page(para('a', 'old a'), para('b', 'old b', 1));
    const result = merge('page', local, server);
    expect(Object.keys(JSON.parse(result.row.doc ?? '{}') as object)).toContain('c');
    expect(result.pending).toBe(true);
  });

  it('keeps a local deletion pending', () => {
    const local = row(page(para('a', 'old a'), para('b', 'old b', 1)), base, { a: hlc(1), b: hlc(1) }, { c: hlc(T_EDIT) });
    const result = merge('page', local, base);
    expect(Object.keys(JSON.parse(result.row.doc ?? '{}') as object)).toEqual(['a', 'b']);
    expect(result.pending).toBe(true);
  });

  it('replaces the document when there are no local changes, keeping timestamps of unchanged blocks', () => {
    const local = row(base, base, { a: hlc(5), b: hlc(5), c: hlc(5) });
    const server = page(para('a', 'old a'), para('b', 'server b', 1), para('c', 'old c', 2));
    const result = merge('page', local, server);
    expect(result.row.doc).toBe(server);
    expect(result.pending).toBe(false);
    expect(result.row.blockHLCs.a).toEqual(hlc(5));
    expect(result.row.blockHLCs.b?.ts).toBeGreaterThan(5);
  });

  it('adopts the server document when the device has none', () => {
    const result = merge('page', undefined, base);
    expect(result.row.doc).toBe(base);
    expect(Object.keys(result.row.blockHLCs).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('mergeServerDoc: whiteboards and task lists', () => {
  const el = (id: string, version: number) => ({ id, type: 'rectangle', version, versionNonce: 1 });
  const board = (...elements: Array<ReturnType<typeof el>>) => JSON.stringify({ elements: Object.fromEntries(elements.map((e) => [e.id, e])), appState: {}, files: {} });

  it('merges whiteboard elements and stays pending while the server lacks local ones', () => {
    const base = board(el('a', 1));
    const local = row(board(el('a', 1), el('mine', 1)), base);
    const result = merge('whiteboard', local, board(el('a', 1), el('theirs', 1)));
    expect(Object.keys((JSON.parse(result.row.doc ?? '{}') as { elements: object }).elements).sort()).toEqual(['a', 'mine', 'theirs']);
    expect(result.pending).toBe(true);
  });

  it('merges base fields and views by key and stays pending while the server lacks the local change', () => {
    const doc = (fieldName: string, viewName: string) =>
      JSON.stringify({ version: 1, fields: { f: { id: 'f', name: fieldName, type: 'text' } }, views: { v: { id: 'v', name: viewName, type: 'grid' } }, fieldOrder: ['f'], viewOrder: ['v'] });
    const local = row(doc('Title', 'Grid'), doc('Name', 'Grid'));
    const result = merge('base', local, doc('Name', 'Table'));
    const merged = JSON.parse(result.row.doc ?? '{}') as { fields: { f: { name: string } }; views: { v: { name: string } } };
    expect([merged.fields.f.name, merged.views.v.name]).toEqual(['Title', 'Table']);
    expect(result.pending).toBe(true);
    expect(result.row.lastSyncedDoc).toBe(doc('Name', 'Table'));
  });

  it('keeps a pending task list when the server did not change it', () => {
    const local = row('{"sections":[{"id":"x"}]}', '{"sections":[]}');
    const result = merge('tasks', local, '{"sections":[]}', hlc(T_EDIT));
    expect(result.row.doc).toBe('{"sections":[{"id":"x"}]}');
    expect(result.pending).toBe(true);
  });

  it('takes the server task list when both changed and the server is newer', () => {
    const local = row('{"sections":[{"id":"x"}]}', '{"sections":[]}');
    const result = merge('tasks', local, '{"sections":[{"id":"y"}]}', hlc(T_EDIT));
    expect(result.row.doc).toBe('{"sections":[{"id":"y"}]}');
    expect(result.pending).toBe(false);
  });

  it('keeps the local task list when both changed and the local edit is newer', () => {
    const local = row('{"sections":[{"id":"x"}]}', '{"sections":[]}');
    const result = merge('tasks', local, '{"sections":[{"id":"y"}]}', hlc(Date.parse('2026-02-01T00:00:00Z')));
    expect(result.row.doc).toBe('{"sections":[{"id":"x"}]}');
    expect(result.pending).toBe(true);
  });
});
