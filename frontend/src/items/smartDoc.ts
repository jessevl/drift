/**
 * @file smartDoc.ts
 * @description The rule document of a smart folder (`.dsmart`) as the client sees it: types, the empty document, a defensive reader, and lookups into the field catalog (generated from shared/smart-fields.json, the same source as the server's). The server validates every document; the reader here only has to be safe on whatever it finds.
 * Mirrors backend/internal/smart/doc.go and validate.go.
 * Used by: the builder, the sentence, the results hook, the places (sidebar, palette, Drive rows) and the local evaluator.
 */
import { SMART_DURATION_UNITS, SMART_FIELDS, SMART_SHOW_KINDS, type SmartDurationUnit, type SmartFieldSpec, type SmartOperatorSpec, type SmartShowKind, type SmartValueKind } from '@/generated/smartFields';

export type { SmartDurationUnit, SmartFieldSpec, SmartOperatorSpec, SmartShowKind, SmartValueKind };

export type SmartScope = { kind: 'workspace' } | { kind: 'folder'; folder: string; subtree: boolean };

export interface SmartRule {
  field: string;
  op: string;
  value?: unknown;
  /** The base field a rule on records reads, by name (fields marked `column` in the catalog). */
  column?: string;
}

export interface SmartGroup {
  op: 'all' | 'any';
  rules: SmartNode[];
}

export type SmartNode = SmartRule | SmartGroup;

export type SmartView = 'list' | 'grid' | 'board' | 'calendar';
export type SmartGroupBy = 'none' | 'kind' | 'folder' | 'due' | 'day';
export type SmartSortBy = 'due' | 'modified' | 'created' | 'name' | 'size' | 'taken';

export interface SmartDisplay {
  view: SmartView;
  groupBy: SmartGroupBy;
  sortBy: SmartSortBy;
  sortDir: 'asc' | 'desc';
}

/** `sidebar` and `home` are read and written back as stored but have no effect. */
export interface SmartPlacement {
  sidebar: boolean;
  rail: boolean;
  home: boolean;
  today: boolean;
  badge: 'attention' | 'quiet';
}

export interface SmartDoc {
  version: 1;
  /** The kinds to show; empty means everything. */
  show: SmartShowKind[];
  scope: SmartScope;
  root: SmartGroup;
  display: SmartDisplay;
  placement: SmartPlacement;
}

/** The duration of a relative date rule. */
export interface SmartDuration {
  n: number;
  unit: SmartDurationUnit;
}

export const SMART_VIEWS: readonly SmartView[] = ['list', 'grid', 'board', 'calendar'];
const SMART_GROUP_BYS: readonly SmartGroupBy[] = ['none', 'kind', 'folder', 'due', 'day'];
const SMART_SORT_BYS: readonly SmartSortBy[] = ['due', 'modified', 'created', 'name', 'size', 'taken'];

/** The groupings to offer: "due" groups records by a date field of their bases, so only a records folder has it. */
export function groupChoices(doc: Pick<SmartDoc, 'show'>): readonly SmartGroupBy[] {
  return showsRows(doc) ? SMART_GROUP_BYS : SMART_GROUP_BYS.filter((g) => g !== 'due');
}

/** The sorts to offer: "due" orders records by a date field of their bases, so only a records folder has it. */
export function sortChoices(doc: Pick<SmartDoc, 'show'>): readonly SmartSortBy[] {
  return showsRows(doc) ? SMART_SORT_BYS : SMART_SORT_BYS.filter((o) => o !== 'due');
}

export function isGroup(node: SmartNode): node is SmartGroup {
  return 'rules' in node;
}

export function emptySmartDoc(): SmartDoc {
  return {
    version: 1,
    show: [],
    scope: { kind: 'workspace' },
    root: { op: 'all', rules: [] },
    display: { view: 'list', groupBy: 'none', sortBy: 'modified', sortDir: 'desc' },
    placement: { sidebar: true, rail: false, home: false, today: false, badge: 'quiet' },
  };
}

// ---------------------------------------------------------------- the catalog

const FIELDS_BY_ID = new Map(SMART_FIELDS.map((field) => [field.id, field]));

export function fieldSpec(id: string): SmartFieldSpec | undefined {
  return FIELDS_BY_ID.get(id);
}

/** The kind of records of bases: shown on their own, never part of "everything". */
export const ROW_KIND: SmartShowKind = 'row';

/** What an empty `show` means: every kind of item (task list files included), not records. */
export const EVERYTHING_KINDS: readonly SmartShowKind[] = SMART_SHOW_KINDS.filter((kind) => kind !== ROW_KIND);

/** The kinds a document shows: everything when `show` is empty. */
export function shownKinds(doc: Pick<SmartDoc, 'show'>): readonly SmartShowKind[] {
  return doc.show.length === 0 ? EVERYTHING_KINDS : doc.show;
}

/** Whether the document lists records of bases (evaluated on the server only). */
export function showsRows(doc: Pick<SmartDoc, 'show'>): boolean {
  return doc.show.length === 1 && doc.show[0] === ROW_KIND;
}

/** Whether a rule on this field and operator can match rows of the kind. */
export function appliesTo(field: SmartFieldSpec, op: SmartOperatorSpec, kind: SmartShowKind): boolean {
  return (op.applies ?? field.applies).includes(kind);
}

/** The operators of a field that apply to at least one shown kind. */
export function operatorsFor(field: SmartFieldSpec, show: readonly SmartShowKind[]): SmartOperatorSpec[] {
  const kinds = show.length === 0 ? EVERYTHING_KINDS : show;
  return field.ops.filter((op) => kinds.some((kind) => appliesTo(field, op, kind)));
}

/** The value a new rule of this kind starts with. */
export function defaultValue(kind: SmartValueKind): unknown {
  switch (kind) {
    case 'none':
      return undefined;
    case 'kinds':
      return ['pdf'];
    case 'text':
    case 'words':
      return '';
    case 'tags':
      return [];
    case 'people':
      return ['me'];
    case 'duration':
      return { n: 7, unit: 'days' } satisfies SmartDuration;
    case 'date':
      return { date: new Date().toISOString().slice(0, 10) };
    case 'daterange': {
      const today = new Date().toISOString().slice(0, 10);
      return { from: today, to: today };
    }
    case 'bytes':
      return 100 * 1024 * 1024;
    case 'bytesrange':
      return { min: 1024 * 1024, max: 100 * 1024 * 1024 };
    case 'bool':
      return true;
    case 'place':
      return { folder: '', subtree: true };
    case 'geo':
      // Not a real position: the rule says "Pick a place" until the person chooses one.
      return { lat: 0, lon: 0, radiusKm: 25, label: '' };
    case 'bases':
      return [];
  }
}



/** The fields the builder offers once these kinds are shown: those that apply to at least one of them. */
export function fieldsFor(show: readonly SmartShowKind[]): SmartFieldSpec[] {
  const kinds = show.length === 0 ? EVERYTHING_KINDS : show;
  return SMART_FIELDS.filter((field) => field.ops.some((op) => kinds.some((kind) => appliesTo(field, op, kind))));
}


/** A new rule for a field: its first operator that applies, with that operator's default value. */
export function newRule(fieldId: string, show: readonly SmartShowKind[]): SmartRule {
  const field = fieldSpec(fieldId);
  const op = field ? operatorsFor(field, show)[0] : undefined;
  if (!field || !op) return { field: fieldId, op: '' };
  const value = defaultValue(op.value);
  const rule: SmartRule = value === undefined ? { field: field.id, op: op.id } : { field: field.id, op: op.id, value };
  return field.column ? { ...rule, column: '' } : rule;
}


// ---------------------------------------------------------------- reading

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === 'string' ? allowed.find((a) => a === value) : undefined;
}

function readNode(raw: unknown): SmartNode | null {
  if (!isRecord(raw)) return null;
  if ('rules' in raw) {
    const op = oneOf(raw.op, ['all', 'any'] as const);
    if (!op || !Array.isArray(raw.rules)) return null;
    const rules: SmartNode[] = [];
    for (const child of raw.rules) {
      const node = readNode(child);
      if (!node) return null;
      rules.push(node);
    }
    return { op, rules };
  }
  if (typeof raw.field !== 'string' || typeof raw.op !== 'string') return null;
  const rule: SmartRule = raw.value === undefined ? { field: raw.field, op: raw.op } : { field: raw.field, op: raw.op, value: raw.value };
  return typeof raw.column === 'string' ? { ...rule, column: raw.column } : rule;
}

// ---------------------------------------------------------------- stored documents with task rules

/** The rule fields that only existed for tasks. Tasks are found by the views of Tasks; smart folders find items. */
const TASK_RULE_FIELDS: ReadonlySet<string> = new Set(['assignee', 'status', 'due']);

/** The documents that were read with task parts dropped: 'moved' when some were, 'empty' when the folder showed only tasks. */
const LEGACY = new WeakMap<SmartDoc, 'moved' | 'empty'>();

/** What reading this document left out: nothing (null), task rules ('moved'), or the whole folder ('empty': it showed only tasks). A copy of the document is a plain one. */
export function legacyTaskNotice(doc: SmartDoc): 'moved' | 'empty' | null {
  return LEGACY.get(doc) ?? null;
}

function withoutTaskRules(raw: unknown): { node: unknown; dropped: boolean } {
  if (!isRecord(raw) || !Array.isArray(raw.rules)) return { node: raw, dropped: false };
  let dropped = false;
  const rules: unknown[] = [];
  for (const child of raw.rules) {
    if (isRecord(child) && !('rules' in child) && typeof child.field === 'string' && TASK_RULE_FIELDS.has(child.field)) {
      dropped = true;
      continue;
    }
    const inner = withoutTaskRules(child);
    dropped = dropped || inner.dropped;
    rules.push(inner.node);
  }
  return { node: { ...raw, rules }, dropped };
}

/**
 * Reads a stored document. Anything that does not have the shape comes back null (the view then says the rules cannot be
 * read instead of guessing); unknown fields and operators are kept, because the server is the one that refuses them.
 * Task rules, the task kind and the due sort of an older document are dropped (see `legacyTaskNotice`),
 * the same way the server reads it.
 */
export function readSmartDoc(raw: unknown): SmartDoc | null {
  if (!isRecord(raw) || raw.version !== 1) return null;
  const rawShow = Array.isArray(raw.show) ? raw.show.filter((k) => k !== 'task') : null;
  let dropped = Array.isArray(raw.show) && rawShow !== null && rawShow.length !== raw.show.length;
  const emptied = dropped && rawShow !== null && rawShow.length === 0;
  const rootRead = withoutTaskRules(raw.root);
  dropped = dropped || rootRead.dropped;
  const show = rawShow ? rawShow.map((k) => oneOf(k, SMART_SHOW_KINDS)) : null;
  if (!show || show.some((k) => k === undefined)) return null;
  const scope = isRecord(raw.scope) ? raw.scope : null;
  const root = readNode(rootRead.node);
  const display = isRecord(raw.display) ? raw.display : null;
  const placement = isRecord(raw.placement) ? raw.placement : null;
  if (!scope || !root || !isGroup(root) || !display || !placement) return null;
  const view = oneOf(display.view, SMART_VIEWS);
  const rows = show.length === 1 && show[0] === ROW_KIND;
  let groupBy = oneOf(display.groupBy, SMART_GROUP_BYS);
  let sortBy = oneOf(display.sortBy, SMART_SORT_BYS);
  // "Due" orders and groups records by a date field of their bases; items have no due date.
  if (!rows && groupBy === 'due') [groupBy, dropped] = ['none', true];
  if (!rows && sortBy === 'due') [sortBy, dropped] = ['modified', true];
  const sortDir = oneOf(display.sortDir, ['asc', 'desc'] as const);
  const badge = oneOf(placement.badge, ['attention', 'quiet'] as const);
  if (!view || !groupBy || !sortBy || !sortDir || !badge) return null;
  let readScope: SmartScope;
  if (scope.kind === 'workspace') readScope = { kind: 'workspace' };
  else if (scope.kind === 'folder' && typeof scope.folder === 'string') readScope = { kind: 'folder', folder: scope.folder, subtree: scope.subtree === true };
  else return null;
  const doc: SmartDoc = {
    version: 1,
    show: show.filter((k): k is SmartShowKind => k !== undefined),
    scope: readScope,
    root,
    display: { view, groupBy, sortBy, sortDir },
    placement: { sidebar: placement.sidebar === true, rail: placement.rail === true, home: placement.home === true, today: placement.today === true, badge },
  };
  if (dropped) LEGACY.set(doc, emptied ? 'empty' : 'moved');
  return doc;
}

/** Parses the stored JSON text of a document. */
export function parseSmartDoc(json: string | null): SmartDoc | null {
  if (!json) return null;
  try {
    return readSmartDoc(JSON.parse(json));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- value readers

export function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function durationOf(value: unknown): SmartDuration {
  if (isRecord(value) && typeof value.n === 'number') {
    const unit = oneOf(value.unit, SMART_DURATION_UNITS) ?? 'days';
    return { n: value.n, unit };
  }
  return { n: 7, unit: 'days' };
}

export function dateOf(value: unknown): string {
  return isRecord(value) && typeof value.date === 'string' ? value.date : '';
}

export function rangeOf(value: unknown): { from: string; to: string } {
  return isRecord(value) ? { from: typeof value.from === 'string' ? value.from : '', to: typeof value.to === 'string' ? value.to : '' } : { from: '', to: '' };
}

export function bytesOf(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

export function bytesRangeOf(value: unknown): { min: number; max: number } {
  return isRecord(value) ? { min: typeof value.min === 'number' ? value.min : 0, max: typeof value.max === 'number' ? value.max : 0 } : { min: 0, max: 0 };
}

export function placeOf(value: unknown): { folder: string; subtree: boolean } {
  return isRecord(value) ? { folder: typeof value.folder === 'string' ? value.folder : '', subtree: value.subtree !== false } : { folder: '', subtree: true };
}

/** A point and radius of a place rule; lat and lon are 0 until a place is picked. */
export function geoOf(value: unknown): { lat: number; lon: number; radiusKm: number; label: string } {
  if (!isRecord(value)) return { lat: 0, lon: 0, radiusKm: 25, label: '' };
  const num = (v: unknown, fallback: number): number => (typeof v === 'number' ? v : fallback);
  return { lat: num(value.lat, 0), lon: num(value.lon, 0), radiusKm: num(value.radiusKm, 25), label: typeof value.label === 'string' ? value.label : '' };
}

/** How many rules the document has, groups' rules included. */
export function countRules(group: SmartGroup): number {
  return group.rules.reduce((sum, node) => sum + (isGroup(node) ? countRules(node) : 1), 0);
}

