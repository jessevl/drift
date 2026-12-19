/**
 * @file builder.test.ts
 * @description The builder's pure edits: kinds, adding, removing and changing rules and groups, resetting the operator and value when the field changes.
 */
import { describe, expect, it } from 'vitest';
import { addGroup, addRule, changeField, changeOp, removeNode, setColumn, setGroupOp, setValue, showRecords, toggleShow } from './builder';
import { emptySmartDoc, EVERYTHING_KINDS, fieldsFor, isGroup, newRule, showsRows, type SmartDoc } from '@/items/smartDoc';

const base = (): SmartDoc => emptySmartDoc();

describe('toggleShow', () => {
  it('turns one kind off from "everything", and back on to "everything"', () => {
    const off = toggleShow(base(), 'folder', EVERYTHING_KINDS);
    expect(off.show).toEqual(['file', 'page', 'board', 'photo']);
    expect(toggleShow(off, 'folder', EVERYTHING_KINDS).show).toEqual([]);
  });

  it('keeps the catalog order when a kind comes back', () => {
    const doc = { ...base(), show: ['page' as const] };
    expect(toggleShow(doc, 'file', EVERYTHING_KINDS).show).toEqual(['file', 'page']);
  });
});

describe('records', () => {
  it('shows records on their own, with rules that name a base field', () => {
    const doc = showRecords(base(), true);
    expect(showsRows(doc)).toBe(true);
    expect(fieldsFor(doc.show).map((f) => f.id)).toEqual(expect.arrayContaining(['name', 'base', 'cell_person', 'cell_date', 'cell_option', 'cell_checkbox']));
    expect(fieldsFor([]).some((f) => f.column)).toBe(false);
    const withRule = addRule(doc, [], newRule('cell_date', doc.show));
    expect(withRule.root.rules[0]).toEqual({ field: 'cell_date', op: 'is_today', column: '' });
    const named = changeOp(setColumn(withRule, [0], 'Due'), [0], 'in_next');
    expect(named.root.rules[0]).toEqual({ field: 'cell_date', op: 'in_next', value: { n: 7, unit: 'days' }, column: 'Due' });
    expect(setValue(named, [0], { n: 3, unit: 'days' }).root.rules[0]).toMatchObject({ column: 'Due' });
    expect(showRecords(doc, false).show).toEqual([]);
  });
});

describe('rules', () => {
  const withRules = (): SmartDoc => addRule(addRule(base(), [], newRule('tag', [])), [], newRule('status', []));

  it('adds, changes and removes by path', () => {
    const doc = withRules();
    expect(doc.root.rules).toHaveLength(2);
    expect(setValue(doc, [0], ['tax']).root.rules[0]).toMatchObject({ field: 'tag', value: ['tax'] });
    expect(removeNode(doc, [0]).root.rules).toEqual([newRule('status', [])]);
    expect(removeNode(doc, [])).toBe(doc);
  });

  it('starts the operator and value over when the field changes', () => {
    const doc = setValue(withRules(), [0], ['tax']);
    const changed = changeField(doc, [0], 'modified');
    expect(changed.root.rules[0]).toMatchObject({ field: 'modified', op: 'is_today' });
    expect(changed.root.rules[0]).not.toHaveProperty('value');
  });

  it('keeps the value when the new operator reads the same kind of value', () => {
    const doc = setValue(withRules(), [0], ['tax', 'home']);
    expect(changeOp(doc, [0], 'has_all').root.rules[0]).toMatchObject({ op: 'has_all', value: ['tax', 'home'] });
    expect(changeOp(doc, [0], 'has_no_tags').root.rules[0]).toEqual({ field: 'tag', op: 'has_no_tags' });
  });

  it('ignores an operator the field does not have', () => {
    const doc = withRules();
    expect(changeOp(doc, [0], 'is_today')).toBe(doc);
  });
});

describe('groups', () => {
  it('adds an any group and edits inside it', () => {
    let doc = addGroup(base(), newRule('tag', []));
    const group = doc.root.rules[0];
    expect(group && isGroup(group) && group.op).toBe('any');
    doc = addRule(doc, [0], newRule('status', []));
    doc = setGroupOp(doc, [0], 'all');
    doc = setValue(doc, [0, 1], 'done');
    const inner = doc.root.rules[0];
    expect(inner && isGroup(inner) ? inner.rules : null).toHaveLength(2);
    expect(inner && isGroup(inner) ? inner.rules[1] : null).toMatchObject({ field: 'status', value: 'done' });
    expect(removeNode(doc, [0, 0]).root.rules[0]).toMatchObject({ rules: [{ field: 'status' }] });
  });
});

describe('fieldsFor', () => {
  it('offers only the fields that apply to a shown kind', () => {
    const ids = (show: Parameters<typeof fieldsFor>[0]) => fieldsFor(show).map((f) => f.id);
    expect(ids(['file'])).toContain('kind');
    expect(ids(['file'])).not.toContain('status');
    expect(ids(['board'])).not.toContain('kind');
    expect(ids([])).not.toContain('assignee');
    expect(ids([])).not.toContain('due');
    expect(ids([])).toContain('tag');
    expect(ids(['photo'])).toContain('taken');
    expect(ids(['page'])).not.toContain('taken');
  });
});
