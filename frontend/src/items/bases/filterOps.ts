/**
 * @file filterOps.ts
 * @description What the filter popover offers: the operators of each field type with their labels, whether an operator takes a value (and of what kind), and pure edits of a nested all/any filter tree addressed by path.
 * Used by: the filter popover, the conditional-color editor. The operator names are the ones the server compiles (backend/internal/bases/filter.go).
 *
 * A formula, lookup or rollup is filtered by its result type (config.resultType): a number like a number, a date like a
 * date, a boolean like a checkbox, a list by the text of its items, anything else as text.
 */
import { resultTypeOf } from './resultTypes';
import type { BaseDoc, FieldDef, FilterNode } from './types';

export interface OperatorDef {
  op: string;
  label: string;
  /** What the operator reads: nothing, one text, one number, one date, a number of days, a choice, several choices, or a pair. */
  value: 'none' | 'text' | 'number' | 'date' | 'days' | 'option' | 'options' | 'numberRange' | 'dateRange';
}

const TEXT: OperatorDef[] = [
  { op: 'is', label: 'is', value: 'text' },
  { op: 'isNot', label: 'is not', value: 'text' },
  { op: 'contains', label: 'contains', value: 'text' },
  { op: 'notContains', label: 'does not contain', value: 'text' },
  { op: 'startsWith', label: 'starts with', value: 'text' },
  { op: 'endsWith', label: 'ends with', value: 'text' },
  { op: 'isEmpty', label: 'is empty', value: 'none' },
  { op: 'isNotEmpty', label: 'is not empty', value: 'none' },
];

const NUMBER: OperatorDef[] = [
  { op: 'eq', label: '=', value: 'number' },
  { op: 'neq', label: '≠', value: 'number' },
  { op: 'lt', label: '<', value: 'number' },
  { op: 'lte', label: '≤', value: 'number' },
  { op: 'gt', label: '>', value: 'number' },
  { op: 'gte', label: '≥', value: 'number' },
  { op: 'between', label: 'between', value: 'numberRange' },
  { op: 'isEmpty', label: 'is empty', value: 'none' },
  { op: 'isNotEmpty', label: 'is not empty', value: 'none' },
];

const DATE: OperatorDef[] = [
  { op: 'is', label: 'is', value: 'date' },
  { op: 'before', label: 'is before', value: 'date' },
  { op: 'after', label: 'is after', value: 'date' },
  { op: 'onOrBefore', label: 'is on or before', value: 'date' },
  { op: 'onOrAfter', label: 'is on or after', value: 'date' },
  { op: 'between', label: 'is between', value: 'dateRange' },
  { op: 'today', label: 'is today', value: 'none' },
  { op: 'yesterday', label: 'is yesterday', value: 'none' },
  { op: 'tomorrow', label: 'is tomorrow', value: 'none' },
  { op: 'thisWeek', label: 'is this week', value: 'none' },
  { op: 'lastWeek', label: 'is last week', value: 'none' },
  { op: 'nextWeek', label: 'is next week', value: 'none' },
  { op: 'thisMonth', label: 'is this month', value: 'none' },
  { op: 'lastMonth', label: 'is last month', value: 'none' },
  { op: 'nextMonth', label: 'is next month', value: 'none' },
  { op: 'thisYear', label: 'is this year', value: 'none' },
  { op: 'pastDays', label: 'is in the past N days', value: 'days' },
  { op: 'nextDays', label: 'is in the next N days', value: 'days' },
  { op: 'isEmpty', label: 'is empty', value: 'none' },
  { op: 'isNotEmpty', label: 'is not empty', value: 'none' },
];

const CHOICE: OperatorDef[] = [
  { op: 'is', label: 'is', value: 'option' },
  { op: 'isNot', label: 'is not', value: 'option' },
  { op: 'isAny', label: 'is any of', value: 'options' },
  { op: 'isNone', label: 'is none of', value: 'options' },
  { op: 'isEmpty', label: 'is empty', value: 'none' },
  { op: 'isNotEmpty', label: 'is not empty', value: 'none' },
];

const MULTI: OperatorDef[] = [
  { op: 'hasAny', label: 'has any of', value: 'options' },
  { op: 'hasAll', label: 'has all of', value: 'options' },
  { op: 'hasNone', label: 'has none of', value: 'options' },
  { op: 'isEmpty', label: 'is empty', value: 'none' },
  { op: 'isNotEmpty', label: 'is not empty', value: 'none' },
];

const LIST_TEXT: OperatorDef[] = [
  { op: 'contains', label: 'has an item containing', value: 'text' },
  { op: 'notContains', label: 'has no item containing', value: 'text' },
  { op: 'isEmpty', label: 'is empty', value: 'none' },
  { op: 'isNotEmpty', label: 'is not empty', value: 'none' },
];

const CHECKBOX: OperatorDef[] = [
  { op: 'checked', label: 'is checked', value: 'none' },
  { op: 'unchecked', label: 'is not checked', value: 'none' },
];

/** The operators a field can be filtered with; empty for types that cannot be filtered yet. A computed field needs its document for its result type. */
export function operatorsFor(field: FieldDef, doc?: BaseDoc): OperatorDef[] {
  if (field.type === 'formula' || field.type === 'lookup' || field.type === 'rollup') {
    const rt = doc ? resultTypeOf(doc, field) : typeof field.config.resultType === 'string' ? field.config.resultType : 'text';
    return rt === 'number' ? NUMBER : rt === 'date' ? DATE : rt === 'boolean' ? CHECKBOX : rt === 'list' ? LIST_TEXT : TEXT;
  }
  switch (field.type) {
    case 'text':
    case 'longText':
    case 'url':
    case 'email':
    case 'phone':
    case 'page':
      return TEXT;
    case 'number':
    case 'rating':
    case 'progress':
    case 'autoNumber':
      return NUMBER;
    case 'date':
    case 'createdTime':
    case 'lastEditedTime':
      return DATE;
    case 'select':
    case 'status':
      return CHOICE;
    case 'multiSelect':
      return MULTI;
    case 'checkbox':
      return CHECKBOX;
    default:
      return [];
  }
}

/** A new condition on a field: its first operator with an empty value. */
export function newCondition(field: FieldDef, doc?: BaseDoc): FilterNode {
  const first = operatorsFor(field, doc)[0];
  return { field: field.id, op: first?.op ?? 'isEmpty' };
}

/** A path into the tree: the index of the child at each level. */
export type FilterPath = number[];

function children(node: FilterNode): FilterNode[] {
  return 'all' in node ? node.all : 'any' in node ? node.any : [];
}

function withChildren(node: FilterNode, next: FilterNode[]): FilterNode {
  return 'any' in node ? { any: next } : { all: next };
}

/** The node at a path (the root for an empty path). */
export function nodeAt(root: FilterNode, path: FilterPath): FilterNode | undefined {
  let node: FilterNode | undefined = root;
  for (const index of path) node = node ? children(node)[index] : undefined;
  return node;
}

/** Replaces the node at a path. */
export function replaceAt(root: FilterNode, path: FilterPath, next: FilterNode): FilterNode {
  if (path.length === 0) return next;
  const [head, ...rest] = path;
  const kids = children(root).map((child, i) => (i === head ? replaceAt(child, rest, next) : child));
  return withChildren(root, kids);
}

/** Appends a child to the group at a path. */
export function appendAt(root: FilterNode, path: FilterPath, child: FilterNode): FilterNode {
  const group = nodeAt(root, path);
  return group ? replaceAt(root, path, withChildren(group, [...children(group), child])) : root;
}

/** Removes the node at a path (not the root). */
export function removeAt(root: FilterNode, path: FilterPath): FilterNode {
  if (path.length === 0) return root;
  const parentPath = path.slice(0, -1);
  const parent = nodeAt(root, parentPath);
  if (!parent) return root;
  return replaceAt(root, parentPath, withChildren(parent, children(parent).filter((_, i) => i !== path[path.length - 1])));
}

/** Switches a group between "all" (and) and "any" (or). */
export function toggleGroupMode(root: FilterNode, path: FilterPath): FilterNode {
  const group = nodeAt(root, path);
  if (!group || 'field' in group) return root;
  return replaceAt(root, path, 'all' in group ? { any: group.all } : { all: group.any });
}

/** How deep a path may go: the server nests groups three levels. */
export const MAX_FILTER_DEPTH = 3;
