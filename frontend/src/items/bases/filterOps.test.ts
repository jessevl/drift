/**
 * @file filterOps.test.ts
 * @description Filter tree edits by path, and the operators each field type offers.
 */
import { describe, expect, it } from 'vitest';
import { appendAt, newCondition, nodeAt, operatorsFor, removeAt, replaceAt, toggleGroupMode } from './filterOps';
import type { FieldDef, FilterNode } from './types';

const field = (type: FieldDef['type']): FieldDef => ({ id: 'f_a', name: 'A', type, config: {} });

describe('operatorsFor', () => {
  it('offers type-appropriate operators', () => {
    expect(operatorsFor(field('text')).map((o) => o.op)).toContain('contains');
    expect(operatorsFor(field('number')).map((o) => o.op)).toContain('between');
    expect(operatorsFor(field('date')).map((o) => o.op)).toContain('thisWeek');
    expect(operatorsFor(field('multiSelect')).map((o) => o.op)).toContain('hasAll');
    expect(operatorsFor(field('checkbox')).map((o) => o.op)).toEqual(['checked', 'unchecked']);
    expect(operatorsFor(field('attachment'))).toEqual([]);
  });

  it('starts a condition with the first operator', () => {
    expect(newCondition(field('date'))).toEqual({ field: 'f_a', op: 'is' });
  });
});

describe('filter tree edits', () => {
  const leaf = (n: number): FilterNode => ({ field: 'f_a', op: 'gt', value: n });
  const tree: FilterNode = { all: [leaf(1), { any: [leaf(2), leaf(3)] }] };

  it('finds, replaces, appends and removes by path', () => {
    expect(nodeAt(tree, [1, 0])).toEqual(leaf(2));
    expect(nodeAt(replaceAt(tree, [1, 1], leaf(9)), [1, 1])).toEqual(leaf(9));
    expect(nodeAt(appendAt(tree, [1], leaf(4)), [1, 2])).toEqual(leaf(4));
    expect(removeAt(tree, [0])).toEqual({ all: [{ any: [leaf(2), leaf(3)] }] });
    expect(removeAt(tree, [])).toBe(tree);
  });

  it('switches a group between all and any', () => {
    expect(toggleGroupMode(tree, [1])).toEqual({ all: [leaf(1), { all: [leaf(2), leaf(3)] }] });
    expect(toggleGroupMode(tree, [])).toEqual({ any: [leaf(1), { any: [leaf(2), leaf(3)] }] });
  });

  it('never mutates the input', () => {
    const copy = JSON.stringify(tree);
    appendAt(tree, [], leaf(5));
    removeAt(tree, [1, 0]);
    expect(JSON.stringify(tree)).toBe(copy);
  });
});
