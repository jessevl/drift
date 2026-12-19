/**
 * @file localEval.ts
 * @description Evaluates the rules of a smart folder that touch only synced data (native items, tags, dates, location by cached paths, starred, opened) against what the device holds, so counts and embeds work offline and update the moment something is edited locally. A document with a rule over lazy file data (the kind of a plain file, size, text content, the date a photo was taken) is `server-only`: the caller shows the last answer from the server with an "Offline, as of ..." note. It mirrors backend/internal/smart/engine; both run the cases of shared/smart-conformance.json, so they cannot diverge.
 * Used by: the counts hook and the embed when the server cannot be reached.
 */
import { appliesTo, fieldSpec, isGroup, legacyTaskNotice, shownKinds, type SmartDoc, type SmartGroup, type SmartRule, type SmartShowKind } from '@/items/smartDoc';
import { dateOf, durationOf, placeOf, rangeOf, stringsOf, textOf } from '@/items/smartDoc';

export interface LocalItem {
  id: string;
  type: string;
  name: string;
  parent: string;
  /** Ids of the ancestor folders: `/a/b/`. */
  path: string;
  tags: readonly string[] | null;
  created: string;
  updated: string;
  createdBy: string;
  updatedBy: string;
  index?: string;
  hidden?: boolean;
  deleted?: string;
}

export interface LocalData {
  items: readonly LocalItem[];
  /** Per item: starred and the last time it was opened by the viewer. */
  state: Readonly<Record<string, { starred?: boolean; lastOpened?: string } | undefined>>;
}

export interface LocalContext {
  user: string;
  now: Date;
  timezone: string;
  weekStartsSunday?: boolean;
}

export type LocalResult = { serverOnly: true } | { serverOnly: false; ids: string[] };

/** Rules over data the device does not hold. */
const SERVER_ONLY_FIELDS = new Set(['size', 'taken', 'text', 'place']);
const NATIVE_KINDS = new Set(['folder', 'page', 'tasks', 'whiteboard', 'smart']);

function eachRule(group: SmartGroup, fn: (rule: SmartRule) => void): void {
  for (const node of group.rules) {
    if (isGroup(node)) eachRule(node, fn);
    else fn(node);
  }
}

/** Whether every rule can be answered from the device. */
export function canEvaluateLocally(doc: SmartDoc): boolean {
  const shown = shownKinds(doc);
  // Plain files and photos are lazy, and records of bases are never synced as a whole: they are not on the device.
  if (shown.some((k) => k === 'file' || k === 'photo' || k === 'row')) return false;
  let ok = true;
  eachRule(doc.root, (rule) => {
    if (SERVER_ONLY_FIELDS.has(rule.field)) ok = false;
    // People in a photo are faces on the server, never synced.
    if (rule.op === 'in_photo' || rule.op === 'not_in_photo') ok = false;
    if (rule.field === 'kind' && stringsOf(rule.value).some((k) => !NATIVE_KINDS.has(k))) ok = false;
  });
  return ok;
}

// ---------------------------------------------------------------- days

function localDay(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

function parseDay(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addUnits(day: string, n: number, unit: string): string {
  const d = parseDay(day);
  if (unit === 'weeks') d.setUTCDate(d.getUTCDate() + 7 * n);
  else if (unit === 'months') d.setUTCMonth(d.getUTCMonth() + n);
  else d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
}

function weekday(day: string): number {
  return parseDay(day).getUTCDay();
}

/** [from, to) as local day strings; '' is open. */
function interval(op: string, rule: SmartRule, ctx: LocalContext): { from: string; to: string } | null {
  const today = localDay(ctx.now, ctx.timezone);
  const d = durationOf(rule.value);
  switch (op) {
    case 'is_today':
      return { from: today, to: addUnits(today, 1, 'days') };
    case 'is_this_week': {
      let back = weekday(today) - 1;
      if (ctx.weekStartsSunday) back = weekday(today);
      if (back < 0) back += 7;
      const start = addUnits(today, -back, 'days');
      return { from: start, to: addUnits(start, 7, 'days') };
    }
    case 'is_this_month': {
      const first = `${today.slice(0, 8)}01`;
      return { from: first, to: addUnits(first, 1, 'months') };
    }
    case 'in_next':
      return { from: today, to: addUnits(addUnits(today, d.n, d.unit), 1, 'days') };
    case 'within':
    case 'in_last':
      return { from: addUnits(today, -d.n, d.unit), to: addUnits(today, 1, 'days') };
    case 'older_than':
      return { from: '', to: addUnits(today, -d.n, d.unit) };
    case 'before':
      return { from: '', to: dateOf(rule.value) };
    case 'after':
      return { from: addUnits(dateOf(rule.value), 1, 'days'), to: '' };
    case 'on':
      return { from: dateOf(rule.value), to: addUnits(dateOf(rule.value), 1, 'days') };
    case 'between': {
      const r = rangeOf(rule.value);
      return { from: r.from, to: addUnits(r.to, 1, 'days') };
    }
  }
  return null;
}

function inInterval(day: string, iv: { from: string; to: string }): boolean {
  return (iv.from === '' || day >= iv.from) && (iv.to === '' || day < iv.to);
}

/** The local day of a stored UTC database time ("2026-10-13 10:00:00.000Z"). */
function dayOfStored(stored: string, ctx: LocalContext): string {
  const parsed = new Date(stored.includes('T') ? stored : stored.replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? '' : localDay(parsed, ctx.timezone);
}

// ---------------------------------------------------------------- rows

function resolvePeople(ids: string[], ctx: LocalContext): string[] {
  return ids.map((id) => (id === 'me' ? ctx.user : id));
}

function folderPath(data: LocalData, folderId: string): string | null {
  const folder = data.items.find((i) => i.id === folderId && i.type === 'folder' && !i.deleted);
  return folder ? `${folder.path}${folder.id}/` : null;
}

function matchesRule(rule: SmartRule, item: LocalItem, data: LocalData, ctx: LocalContext): boolean {
  const value = rule.value;
  switch (rule.field) {
    case 'kind': {
      const kinds = stringsOf(value);
      const own = item.type === 'folder' && item.index ? 'page' : item.type;
      const hit = kinds.includes(own);
      return rule.op === 'is_not' ? !hit : hit;
    }
    case 'name': {
      const name = item.name.toLowerCase();
      const wanted = textOf(value).trim().toLowerCase();
      if (rule.op === 'is') return name === wanted;
      if (rule.op === 'starts_with') return name.startsWith(wanted);
      return name.includes(wanted);
    }
    case 'tag': {
      const tags = [...(item.tags ?? [])];
      const wanted = stringsOf(value);
      switch (rule.op) {
        case 'has_any':
          return wanted.some((t) => tags.includes(t));
        case 'has_all':
          return wanted.every((t) => tags.includes(t));
        case 'has_none':
          return !wanted.some((t) => tags.includes(t));
        default:
          return tags.length === 0;
      }
    }
    case 'person': {
      const by = resolvePeople(stringsOf(value), ctx);
      const modified = rule.op === 'modified_by' || rule.op === 'not_modified_by';
      const who = modified ? item.updatedBy : item.createdBy;
      const hit = by.includes(who);
      return rule.op.startsWith('not_') ? !hit : hit;
    }
    case 'modified':
    case 'created': {
      const stored = rule.field === 'modified' ? item.updated : item.created;
      const iv = interval(rule.op, rule, ctx);
      return iv !== null && inInterval(dayOfStored(stored, ctx), iv);
    }
    case 'opened': {
      const opened = data.state[item.id]?.lastOpened ?? '';
      if (rule.op === 'never') return opened === '';
      if (opened === '') return false;
      const iv = interval(rule.op, rule, ctx);
      return iv !== null && inInterval(dayOfStored(opened, ctx), iv);
    }
    case 'starred': {
      const starred = data.state[item.id]?.starred === true;
      return (value === true) === (rule.op === 'is') ? starred : !starred;
    }
    case 'location': {
      const place = placeOf(value);
      const { parent, path } = item;
      let inside: boolean;
      if (place.folder === 'root') inside = place.subtree || parent === '';
      else {
        const folder = folderPath(data, place.folder);
        if (folder === null) return false;
        inside = place.subtree ? path.startsWith(folder) : parent === place.folder;
      }
      return rule.op === 'not_in' ? !inside : inside;
    }
  }
  return false;
}

function appliesToRow(rule: SmartRule, kind: SmartShowKind): boolean {
  const field = fieldSpec(rule.field);
  const op = field?.ops.find((o) => o.id === rule.op);
  return Boolean(field && op && appliesTo(field, op, kind));
}

function evalGroup(group: SmartGroup, item: LocalItem, kind: SmartShowKind, data: LocalData, ctx: LocalContext): boolean {
  const results: boolean[] = [];
  for (const node of group.rules) {
    if (isGroup(node)) {
      if (node.rules.length === 0) continue;
      results.push(evalGroup(node, item, kind, data, ctx));
    } else results.push(appliesToRow(node, kind) && matchesRule(node, item, data, ctx));
  }
  if (results.length === 0) return true;
  return group.op === 'any' ? results.some(Boolean) : results.every(Boolean);
}

/** The shown kind an item counts as, among the kinds the document shows; null when the document does not show it. */
function kindOfItem(item: LocalItem, shown: readonly SmartShowKind[], everything: boolean): SmartShowKind | null {
  const isPage = item.type === 'page' || (item.type === 'folder' && Boolean(item.index));
  const candidate: SmartShowKind | null = isPage ? 'page' : item.type === 'whiteboard' ? 'board' : item.type === 'folder' ? 'folder' : null;
  if (candidate === null) {
    // Task list files and smart folders are part of "everything" and behave like boards for the rules.
    return everything && (item.type === 'tasks' || item.type === 'smart') ? 'board' : null;
  }
  return shown.includes(candidate) ? candidate : null;
}

/** The ids that match, in no particular order (the server's order is by sort key); or `serverOnly`. */
export function evaluateLocal(doc: SmartDoc, data: LocalData, ctx: LocalContext): LocalResult {
  // A stored folder that showed only tasks shows nothing, on the device as on the server.
  if (legacyTaskNotice(doc) === 'empty') return { serverOnly: false, ids: [] };
  if (!canEvaluateLocally(doc)) return { serverOnly: true };
  const shown = shownKinds(doc);
  const everything = doc.show.length === 0;
  const scope = doc.scope.kind === 'folder' ? ({ field: 'location', op: 'in', value: { folder: doc.scope.folder, subtree: doc.scope.subtree } } satisfies SmartRule) : null;
  const ids: string[] = [];
  for (const item of data.items) {
    if (item.deleted || item.hidden) continue;
    const kind = kindOfItem(item, shown, everything);
    if (kind === null) continue;
    if (!evalGroup(doc.root, item, kind, data, ctx)) continue;
    if (scope && !matchesRule(scope, item, data, ctx)) continue;
    ids.push(item.id);
  }
  return { serverOnly: false, ids };
}
