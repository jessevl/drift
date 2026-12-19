/**
 * @file docOps.test.ts
 * @description Document edits: fields and views are added, renamed, described, duplicated, placed, tombstoned and ordered without mutating the input, and deleting a field cleans the views that used it.
 */
import { describe, expect, it } from 'vitest';
import { emptyBaseDoc, type ViewDef } from '@/items/bases/types';
import { ADDABLE_FIELD_TYPES, addField, addOption, addOptions, addView, baseDescription, deleteField, setDescription, deleteView, duplicateField, duplicateView, placeField, setFieldDescription, moveField, moveFieldBefore, moveOption, moveView, renameField, setFieldType, setOption, setViewField, setViewFilter, setViewGroups, setViewSorts, viewFieldIds } from './docOps';
import { setViewLocked } from '@/items/bases/locks';

describe('docOps', () => {
  it('adds a field at the end with the default config of its type', () => {
    const doc = emptyBaseDoc();
    const { doc: next, id } = addField(doc, ' Stage ', 'status');
    expect(next.fieldOrder).toEqual([...doc.fieldOrder, id]);
    expect(next.fields[id]).toMatchObject({ name: 'Stage', type: 'status' });
    expect(next.fields[id]?.config.options).toHaveLength(3);
    expect(doc.fieldOrder).toHaveLength(1);
  });

  it('renames, retypes and moves fields', () => {
    const base = addField(emptyBaseDoc(), 'A', 'text');
    const { doc, id } = addField(base.doc, 'B', 'text');
    expect(renameField(doc, id, 'Bee').fields[id]?.name).toBe('Bee');
    expect(renameField(doc, id, '  ').fields[id]?.name).toBe('B');
    expect(setFieldType(doc, id, 'rating').fields[id]?.config).toEqual({ max: 5 });
    expect(moveField(doc, id, 0).fieldOrder[0]).toBe(id);
  });

  it('tombstones a field and cleans the views, but never the primary field', () => {
    const { doc, id } = addField(emptyBaseDoc(), 'Cost', 'number');
    const viewId = doc.viewOrder[0] as string;
    let next = setViewSorts(doc, viewId, [{ field: id, dir: 'asc' }]);
    next = setViewGroups(next, viewId, [{ field: id, dir: 'asc' }]);
    next = setViewFilter(next, viewId, { all: [{ field: id, op: 'gt', value: 1 }] });
    const removed = deleteField(next, id);
    expect(removed.fields[id]?.deleted).toBe(true);
    expect(removed.fieldOrder).toContain(id);
    expect(removed.views[viewId]).toMatchObject({ sorts: [], groups: [], filter: { all: [] } });
    expect(deleteField(doc, doc.primaryField)).toBe(doc);
  });

  it('hides a field in one view only', () => {
    const { doc, id } = addField(emptyBaseDoc(), 'Notes', 'longText');
    const first = doc.viewOrder[0] as string;
    const both = addView(doc, 'Second');
    const hidden = setViewField(both.doc, first, id, { hidden: true });
    expect(viewFieldIds(hidden, hidden.views[first] as ViewDef)).not.toContain(id);
    expect(viewFieldIds(hidden, hidden.views[both.id] as ViewDef)).toContain(id);
    expect(viewFieldIds(hidden, hidden.views[first] as ViewDef, true)).toContain(id);
  });

  it('keeps at least one view', () => {
    const doc = emptyBaseDoc();
    expect(deleteView(doc, doc.viewOrder[0] as string)).toBe(doc);
    const two = addView(doc, 'Board');
    expect(deleteView(two.doc, two.id).viewOrder).toEqual(doc.viewOrder);
  });

  it('keeps a description in the document and removes it when emptied', () => {
    const doc = emptyBaseDoc();
    expect(baseDescription(doc)).toBe('');
    const set = setDescription(doc, '  Spending by month ');
    expect(baseDescription(set)).toBe('Spending by month');
    expect(doc.description).toBeUndefined();
    expect(setDescription(set, 'Spending by month')).toBe(set);
    expect('description' in setDescription(set, ' ')).toBe(false);
  });

  it('adds options with a color', () => {
    const { doc, id } = addField(emptyBaseDoc(), 'Kind', 'select');
    const added = addOption(doc, id, 'Red');
    expect(added.doc.fields[id]?.config.options?.[0]).toMatchObject({ id: added.id, name: 'Red' });
  });

  it('offers the people fields', () => {
    expect(ADDABLE_FIELD_TYPES.map((t) => t.type)).toEqual(expect.arrayContaining(['member', 'createdBy', 'lastEditedBy']));
  });

  it('moves a field before another, or to the end', () => {
    let doc = addField(emptyBaseDoc(), 'A', 'text').doc;
    const b = addField(doc, 'B', 'text');
    doc = b.doc;
    const [name, a] = doc.fieldOrder as [string, string, string];
    expect(moveFieldBefore(doc, b.id, a).fieldOrder).toEqual([name, b.id, a]);
    expect(moveFieldBefore(doc, name, null).fieldOrder).toEqual([a, b.id, name]);
    expect(moveFieldBefore(doc, a, a)).toBe(doc);
  });

  it('edits options: adds by name, renames, recolors, regroups and reorders', () => {
    const made = addField(emptyBaseDoc(), 'Stage', 'status');
    let doc = addOptions(made.doc, made.id, ['Blocked', 'Waiting']);
    const options = () => doc.fields[made.id]?.config.options ?? [];
    expect(options().map((o) => o.name)).toEqual(['To do', 'In progress', 'Done', 'Blocked', 'Waiting']);
    const blocked = options()[3]?.id ?? '';
    doc = setOption(doc, made.id, blocked, { name: ' Stuck ', color: 'red', group: 'doing' });
    expect(options()[3]).toMatchObject({ name: 'Stuck', color: 'red', group: 'doing' });
    expect(setOption(doc, made.id, blocked, { name: '  ' }).fields[made.id]?.config.options?.[3]?.name).toBe('Stuck');
    doc = moveOption(doc, made.id, blocked, 0);
    expect(options()[0]?.id).toBe(blocked);
  });

  it('duplicates a view unlocked and next to it, and reorders tabs', () => {
    let doc = addView(emptyBaseDoc(), 'Board', 'kanban').doc;
    const [first, second] = doc.viewOrder as [string, string];
    doc = setViewLocked(setViewSorts(doc, first, [{ field: doc.primaryField, dir: 'desc' }]), first, true);
    const copy = duplicateView(doc, first);
    expect(copy.doc.viewOrder).toEqual([first, copy.id, second]);
    expect(copy.doc.views[copy.id]).toMatchObject({ name: `${doc.views[first]?.name} copy`, sorts: [{ field: doc.primaryField, dir: 'desc' }] });
    expect(copy.doc.views[copy.id]?.locked).toBeUndefined();
    expect(moveView(copy.doc, second, 0).viewOrder).toEqual([second, first, copy.id]);
  });

  it('duplicates a field next to it under a free name, without the reverse link', () => {
    const a = addField(emptyBaseDoc(), 'Stage', 'status');
    const b = addField(a.doc, 'Owner', 'relation', { target: 'b2', reverseOf: 'f_x', multiple: true });
    const once = duplicateField(b.doc, a.id);
    expect(once.doc.fields[once.id]).toMatchObject({ name: 'Stage (2)', type: 'status' });
    expect(once.doc.fields[once.id]?.config.options).toEqual(a.doc.fields[a.id]?.config.options);
    expect(once.doc.fieldOrder.indexOf(once.id)).toBe(once.doc.fieldOrder.indexOf(a.id) + 1);
    const twice = duplicateField(once.doc, a.id);
    expect(twice.doc.fields[twice.id]?.name).toBe('Stage (3)');
    const rel = duplicateField(b.doc, b.id);
    expect(rel.doc.fields[rel.id]?.config).toEqual({ target: 'b2', multiple: true });
  });

  it('places a field to the left or right of another and sets or clears its description', () => {
    const a = addField(emptyBaseDoc(), 'A', 'text');
    const b = addField(a.doc, 'B', 'text');
    const c = addField(b.doc, 'C', 'text');
    expect(placeField(c.doc, c.id, { next: a.id, side: 'left' }).fieldOrder.slice(-3)).toEqual([c.id, a.id, b.id]);
    expect(placeField(c.doc, c.id, { next: a.id, side: 'right' }).fieldOrder.slice(-3)).toEqual([a.id, c.id, b.id]);
    expect(placeField(c.doc, c.id, { next: 'gone', side: 'right' })).toBe(c.doc);
    const described = setFieldDescription(c.doc, a.id, '  What it is ');
    expect(described.fields[a.id]?.description).toBe('What it is');
    expect('description' in (setFieldDescription(described, a.id, ' ').fields[a.id] ?? {})).toBe(false);
  });
});
