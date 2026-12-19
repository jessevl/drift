/**
 * @file baseDocMerge.test.ts
 * @description Tests for the key-level merge of base documents: diffs into patches, the server's rules, and the three-way merge.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { applyBaseDocPatch, extractBaseDocChanges, hasBaseDocChanges, mergeBaseDocs, parseBaseDocJson } from './baseDocMerge';

const field = (id: string, name: string, extra: object = {}) => ({ id, name, type: 'text', config: {}, ...extra });
const view = (id: string, name: string, extra: object = {}) => ({ id, name, type: 'grid', ...extra });

function doc(parts: { fields?: object[]; views?: object[]; autoSeq?: number; deletedViews?: string[]; description?: string }): string {
  const fields = parts.fields ?? [field('f_a', 'Name'), field('f_b', 'Qty')];
  const views = parts.views ?? [view('v_1', 'Grid'), view('v_2', 'Board')];
  const keyed = (list: object[]) => Object.fromEntries(list.map((x) => [(x as { id: string }).id, x]));
  return JSON.stringify({
    version: 1,
    primaryField: 'f_a',
    fields: keyed(fields),
    fieldOrder: fields.filter((f) => !(f as { deleted?: boolean }).deleted).map((f) => (f as { id: string }).id),
    views: keyed(views),
    viewOrder: views.map((v) => (v as { id: string }).id),
    autoSeq: parts.autoSeq ?? 1,
    ...(parts.deletedViews ? { deletedViews: parts.deletedViews } : {}),
    ...(parts.description !== undefined ? { description: parts.description } : {}),
  });
}

const BASE = doc({});

describe('extractBaseDocChanges', () => {
  it('names only the fields and views that changed', () => {
    const next = doc({ fields: [field('f_a', 'Title'), field('f_b', 'Qty')], views: [view('v_1', 'Grid'), view('v_2', 'Board')] });
    const patch = extractBaseDocChanges(BASE, next);
    expect(Object.keys(patch.fields ?? {})).toEqual(['f_a']);
    expect(patch.views).toBeUndefined();
    expect(patch.fieldOrder).toBeUndefined();
    expect(hasBaseDocChanges(patch)).toBe(true);
  });

  it('is empty for equal documents, whatever the key order', () => {
    expect(hasBaseDocChanges(extractBaseDocChanges(BASE, JSON.stringify(JSON.parse(BASE) as object)))).toBe(false);
    expect(hasBaseDocChanges(extractBaseDocChanges(BASE, BASE))).toBe(false);
  });

  it('lists a removed view as deleted, new views with their order, and changed top-level values', () => {
    const next = doc({ views: [view('v_2', 'Board'), view('v_3', 'New')], autoSeq: 4, description: 'Budget' });
    const patch = extractBaseDocChanges(BASE, next);
    expect(patch.deletedViews).toEqual(['v_1']);
    expect(Object.keys(patch.views ?? {})).toEqual(['v_3']);
    expect(patch.viewOrder).toEqual(['v_2', 'v_3']);
    expect(patch.top).toEqual({ autoSeq: 4, description: 'Budget' });
  });

  it('sends a deleted field as an ordinary change (a tombstone)', () => {
    const next = doc({ fields: [field('f_a', 'Name'), field('f_b', 'Qty', { deleted: true })] });
    const patch = extractBaseDocChanges(BASE, next);
    expect(patch.fields).toEqual({ f_b: field('f_b', 'Qty', { deleted: true }) });
    expect(patch.fieldOrder).toEqual(['f_a']);
  });
});

describe('applyBaseDocPatch (the server rules)', () => {
  it('keeps both of two concurrent edits to different keys, in any order', () => {
    const a = { fields: { f_a: field('f_a', 'Title') } };
    const b = { views: { v_1: view('v_1', 'Table') } };
    for (const order of [[a, b], [b, a]]) {
      const result = order.reduce((d, p) => applyBaseDocPatch(d, p), BASE);
      const parsed = parseBaseDocJson(result) as { fields: Record<string, { name: string }>; views: Record<string, { name: string }> };
      expect(parsed.fields.f_a?.name).toBe('Title');
      expect(parsed.views.v_1?.name).toBe('Table');
    }
  });

  it('resolves the same key by arrival order', () => {
    const result = applyBaseDocPatch(applyBaseDocPatch(BASE, { views: { v_1: view('v_1', 'First') } }), { views: { v_1: view('v_1', 'Second') } });
    expect((parseBaseDocJson(result).views as Record<string, { name: string }>).v_1?.name).toBe('Second');
  });

  it('lets a delete win over an edit of a view, and a tombstone over an edit of a field', () => {
    const edit = { views: { v_2: view('v_2', 'Edited') } };
    const del = { deletedViews: ['v_2'] };
    for (const order of [[del, edit], [edit, del]]) {
      const parsed = parseBaseDocJson(order.reduce((d, p) => applyBaseDocPatch(d, p), BASE));
      expect(Object.keys(parsed.views as object)).toEqual(['v_1']);
      expect(parsed.viewOrder).toEqual(['v_1']);
      expect(parsed.deletedViews).toEqual(['v_2']);
    }
    const dead = applyBaseDocPatch(BASE, { fields: { f_b: field('f_b', 'Qty', { deleted: true }) } });
    const late = parseBaseDocJson(applyBaseDocPatch(dead, { fields: { f_b: field('f_b', 'Back') } }));
    expect((late.fields as Record<string, { deleted?: boolean }>).f_b?.deleted).toBe(true);
    expect(late.fieldOrder).toEqual(['f_a']);
  });

  it('appends ids another device added to the order, and only grows autoSeq', () => {
    const one = applyBaseDocPatch(BASE, { fields: { f_c: field('f_c', 'C') }, fieldOrder: ['f_a', 'f_b', 'f_c'] });
    const two = parseBaseDocJson(applyBaseDocPatch(one, { fields: { f_d: field('f_d', 'D') }, fieldOrder: ['f_a', 'f_b', 'f_d'], top: { autoSeq: 0 } }));
    expect(two.fieldOrder).toEqual(['f_a', 'f_b', 'f_d', 'f_c']);
    expect(two.autoSeq).toBe(1);
    expect(parseBaseDocJson(applyBaseDocPatch(BASE, { top: { autoSeq: 7 } })).autoSeq).toBe(7);
  });
});

describe('mergeBaseDocs', () => {
  it('lays the device changes since the last sync onto the server document', () => {
    const local = doc({ fields: [field('f_a', 'Title'), field('f_b', 'Qty')] });
    const remote = doc({ views: [view('v_1', 'Table'), view('v_2', 'Board')] });
    const { merged, hadLocalChanges } = mergeBaseDocs(local, remote, BASE);
    const parsed = parseBaseDocJson(merged) as { fields: Record<string, { name: string }>; views: Record<string, { name: string }> };
    expect(parsed.fields.f_a?.name).toBe('Title');
    expect(parsed.views.v_1?.name).toBe('Table');
    expect(hadLocalChanges).toBe(true);
  });

  it('takes the server document when nothing changed here, and does not resurrect a view deleted elsewhere', () => {
    const remote = doc({ views: [view('v_1', 'Grid')], deletedViews: ['v_2'] });
    const result = mergeBaseDocs(BASE, remote, BASE);
    expect(result.hadLocalChanges).toBe(false);
    expect(Object.keys(parseBaseDocJson(result.merged).views as object)).toEqual(['v_1']);
  });

  it('lets a local edit of a key win over the server value of the same key', () => {
    const local = doc({ views: [view('v_1', 'Mine'), view('v_2', 'Board')] });
    const remote = doc({ views: [view('v_1', 'Theirs'), view('v_2', 'Board')] });
    const merged = parseBaseDocJson(mergeBaseDocs(local, remote, BASE).merged).views as Record<string, { name: string }>;
    expect(merged.v_1?.name).toBe('Mine');
  });
});
