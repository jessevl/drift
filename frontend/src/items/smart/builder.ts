/**
 * @file builder.ts
 * @description The pure edits of the rule builder: toggle a kind, add, remove and change rules and groups (addressed by their path in the tree), change the display and placement. Changing a rule's field resets its operator and value; the tree never nests deeper than the server allows.
 * Used by: the editor, the natural-language input and the palette's "save as smart folder".
 */
import {
  defaultValue,
  fieldSpec,
  isGroup,
  newRule,
  ROW_KIND,
  type SmartDisplay,
  type SmartDoc,
  type SmartGroup,
  type SmartNode,
  type SmartPlacement,
  type SmartRule,
  type SmartScope,
  type SmartShowKind,
} from '@/items/smartDoc';

/** Where a node is: the indexes to follow from the root's rules. [] is the root group itself. */
export type NodePath = readonly number[];

function mapAt(group: SmartGroup, path: NodePath, edit: (node: SmartNode) => SmartNode | null): SmartGroup {
  const [head, ...rest] = path;
  if (head === undefined) return group;
  const rules: SmartNode[] = [];
  group.rules.forEach((node, index) => {
    if (index !== head) {
      rules.push(node);
      return;
    }
    if (rest.length === 0) {
      const next = edit(node);
      if (next) rules.push(next);
    } else if (isGroup(node)) {
      rules.push(mapAt(node, rest, edit));
    } else {
      rules.push(node);
    }
  });
  return { ...group, rules };
}

function groupAt(doc: SmartDoc, path: NodePath): SmartGroup | null {
  let group: SmartGroup = doc.root;
  for (const index of path) {
    const node = group.rules[index];
    if (!node || !isGroup(node)) return null;
    group = node;
  }
  return group;
}

function editGroup(doc: SmartDoc, path: NodePath, edit: (group: SmartGroup) => SmartGroup): SmartDoc {
  if (path.length === 0) return { ...doc, root: edit(doc.root) };
  return { ...doc, root: mapAt(doc.root, path, (node) => (isGroup(node) ? edit(node) : node)) };
}

/** Turns a kind on or off. Rules that apply only to a kind that is no longer shown stay in the document (they match nothing until the kind returns). */
export function toggleShow(doc: SmartDoc, kind: SmartShowKind, all: readonly SmartShowKind[]): SmartDoc {
  const shown = doc.show.length === 0 ? [...all] : doc.show;
  const next = shown.includes(kind) ? shown.filter((k) => k !== kind) : all.filter((k) => k === kind || shown.includes(k));
  // Every kind on is the same as "everything"; the document stores the empty list for it.
  return { ...doc, show: next.length === all.length ? [] : next };
}

export function setScope(doc: SmartDoc, scope: SmartScope): SmartDoc {
  return { ...doc, scope };
}

export function setGroupOp(doc: SmartDoc, path: NodePath, op: 'all' | 'any'): SmartDoc {
  return editGroup(doc, path, (group) => ({ ...group, op }));
}

/** Adds a rule to the group at `path`; the field defaults to the first the shown kinds offer. */
export function addRule(doc: SmartDoc, path: NodePath, rule: SmartRule): SmartDoc {
  return editGroup(doc, path, (group) => ({ ...group, rules: [...group.rules, rule] }));
}

/** Adds an `any` group holding the rule to the root. Groups do not nest further (the server allows two levels). */
export function addGroup(doc: SmartDoc, rule: SmartRule): SmartDoc {
  return { ...doc, root: { ...doc.root, rules: [...doc.root.rules, { op: 'any', rules: [rule] }] } };
}

export function removeNode(doc: SmartDoc, path: NodePath): SmartDoc {
  if (path.length === 0) return doc;
  return { ...doc, root: mapAt(doc.root, path, () => null) };
}

function ruleAt(doc: SmartDoc, path: NodePath): SmartRule | null {
  const parent = groupAt(doc, path.slice(0, -1));
  const node = parent?.rules[path[path.length - 1] ?? -1];
  return node && !isGroup(node) ? node : null;
}

function replaceRule(doc: SmartDoc, path: NodePath, rule: SmartRule): SmartDoc {
  return { ...doc, root: mapAt(doc.root, path, () => rule) };
}

/** Changes a rule's field: its operator and value start over, because they belong to the old field. */
export function changeField(doc: SmartDoc, path: NodePath, fieldId: string): SmartDoc {
  if (!ruleAt(doc, path)) return doc;
  return replaceRule(doc, path, newRule(fieldId, doc.show));
}

/** Changes a rule's operator; the value is kept when the new operator reads the same kind of value, and starts over otherwise. */
export function changeOp(doc: SmartDoc, path: NodePath, opId: string): SmartDoc {
  const rule = ruleAt(doc, path);
  const field = rule ? fieldSpec(rule.field) : undefined;
  const op = field?.ops.find((o) => o.id === opId);
  if (!rule || !field || !op) return doc;
  const previous = field.ops.find((o) => o.id === rule.op);
  const keep = previous?.value === op.value && op.value !== 'none';
  const value = keep ? rule.value : defaultValue(op.value);
  return replaceRule(doc, path, withColumn(rule, value === undefined ? { field: rule.field, op: opId } : { field: rule.field, op: opId, value }));
}

/** Keeps the base field a rule on records names across an operator or value change. */
function withColumn(from: SmartRule, rule: SmartRule): SmartRule {
  return from.column === undefined ? rule : { ...rule, column: from.column };
}

/** Names the base field a rule on records reads. */
export function setColumn(doc: SmartDoc, path: NodePath, column: string): SmartDoc {
  const rule = ruleAt(doc, path);
  if (!rule) return doc;
  return replaceRule(doc, path, { ...rule, column });
}

/** Shows records of bases (on their own) or goes back to everything. */
export function showRecords(doc: SmartDoc, on: boolean): SmartDoc {
  return { ...doc, show: on ? [ROW_KIND] : [] };
}

export function setValue(doc: SmartDoc, path: NodePath, value: unknown): SmartDoc {
  const rule = ruleAt(doc, path);
  if (!rule) return doc;
  return replaceRule(doc, path, withColumn(rule, { field: rule.field, op: rule.op, value }));
}

export function setDisplay(doc: SmartDoc, patch: Partial<SmartDisplay>): SmartDoc {
  return { ...doc, display: { ...doc.display, ...patch } };
}

export function setPlacement(doc: SmartDoc, patch: Partial<SmartPlacement>): SmartDoc {
  return { ...doc, placement: { ...doc.placement, ...patch } };
}
