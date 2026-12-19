/**
 * @file sentence.ts
 * @description The rule sentence of a smart folder ("Files and photos · modified in the next 14 days · in House"): what the Drive row, the palette and the results header say about it. Mirrors backend/internal/smart/sentence.go; both are tested against shared/smart-sentences.json, so the excerpt the server writes and the sentence the editor shows cannot drift apart.
 * Used by: the editor, the saved view, the palette entries and the places.
 */
import { bytesOf, bytesRangeOf, dateOf, durationOf, geoOf, isGroup, placeOf, rangeOf, stringsOf, textOf, type SmartDoc, type SmartGroup, type SmartRule, type SmartShowKind } from '@/items/smartDoc';

/** Resolves ids to display names; an empty answer means the folder or person is missing. */
export interface SentenceNames {
  folder?: (id: string) => string;
  user?: (id: string) => string;
}

const SHOW_LABELS: Record<SmartShowKind, string> = { file: 'files', page: 'pages', board: 'boards', photo: 'photos', folder: 'folders', row: 'records' };

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** A size the way listings write it: 1024-based, one decimal below 10. */
export function formatSize(bytes: number): string {
  if (bytes <= 0) return '0 B';
  let value = bytes;
  let exp = 0;
  while (value >= 1024 && exp < UNITS.length - 1) {
    value /= 1024;
    exp++;
  }
  return exp === 0 || value >= 10 ? `${Math.floor(value + 0.5)} ${UNITS[exp]}` : `${value.toFixed(1)} ${UNITS[exp]}`;
}

function plural(count: number, unit: string): string {
  const word = unit.replace(/s$/, '');
  return count === 1 ? `1 ${word}` : `${count} ${word}s`;
}

function folderName(names: SentenceNames, id: string): string {
  return names.folder?.(id) || 'a missing folder';
}

function personName(names: SentenceNames, id: string): string {
  if (id === 'me') return 'you';
  return names.user?.(id) || 'someone';
}

function people(names: SentenceNames, ids: string[]): string {
  return ids.map((id) => personName(names, id)).join(' or ');
}

function datePhrase(noun: string, rule: SmartRule): string {
  const d = durationOf(rule.value);
  switch (rule.op) {
    case 'is_today':
      return `${noun} today`;
    case 'is_this_week':
      return `${noun} this week`;
    case 'is_this_month':
      return `${noun} this month`;
    case 'in_next':
      return `${noun} in the next ${plural(d.n, d.unit)}`;
    case 'in_last':
      return `${noun} in the last ${plural(d.n, d.unit)}`;
    case 'older_than':
      return `${noun} more than ${plural(d.n, d.unit)} ago`;
    case 'before':
      return `${noun} before ${dateOf(rule.value)}`;
    case 'after':
      return `${noun} after ${dateOf(rule.value)}`;
    case 'on':
      return `${noun} on ${dateOf(rule.value)}`;
    case 'between': {
      const r = rangeOf(rule.value);
      return `${noun} between ${r.from} and ${r.to}`;
    }
  }
  return '';
}

/** One rule in words ("modified in the next 14 days"), or '' for a rule the catalog does not know. */
export function rulePhrase(rule: SmartRule, names: SentenceNames = {}): string {
  const strings = stringsOf(rule.value);
  switch (rule.field) {
    case 'kind':
      return `kind is ${rule.op === 'is_not' ? 'not ' : ''}${strings.join(' or ')}`;
    case 'name': {
      const verb = { contains: 'contains', starts_with: 'starts with', is: 'is' }[rule.op];
      return verb ? `name ${verb} "${textOf(rule.value)}"` : '';
    }
    case 'text':
      return `text contains "${textOf(rule.value)}"`;
    case 'tag':
      if (rule.op === 'has_all') return `tagged ${strings.join(' and ')}`;
      if (rule.op === 'has_none') return `not tagged ${strings.join(' or ')}`;
      if (rule.op === 'has_no_tags') return 'untagged';
      return `tagged ${strings.join(' or ')}`;
    case 'person': {
      if (rule.op === 'in_photo') return `with ${textOf(rule.value)}`;
      if (rule.op === 'not_in_photo') return `without ${textOf(rule.value)}`;
      const verb = { created_by: 'created by', not_created_by: 'not created by', modified_by: 'changed by', not_modified_by: 'not changed by' }[rule.op];
      return verb ? `${verb} ${people(names, strings)}` : '';
    }
    case 'modified':
      return datePhrase('modified', rule);
    case 'created':
      return datePhrase('created', rule);
    case 'taken':
      return datePhrase('taken', rule);
    case 'opened': {
      const d = durationOf(rule.value);
      if (rule.op === 'never') return 'never opened';
      if (rule.op === 'older_than') return `not opened in ${plural(d.n, d.unit)}`;
      return `opened in the last ${plural(d.n, d.unit)}`;
    }
    case 'starred':
      return (rule.value === true) === (rule.op === 'is') ? 'starred' : 'not starred';
    case 'location': {
      const place = placeOf(rule.value);
      const name = folderName(names, place.folder);
      if (rule.op === 'not_in') return `${place.subtree ? 'not in' : 'not directly in'} ${name}`;
      return `${place.subtree ? 'in' : 'directly in'} ${name}`;
    }
    case 'screenshot':
      return (rule.value === true) === (rule.op === 'is') ? 'screenshots' : 'not screenshots';
    case 'place': {
      if (rule.op === 'any') return 'with a location';
      const geo = geoOf(rule.value);
      const where = geo.label !== '' ? geo.label : `${geo.lat.toFixed(2)}, ${geo.lon.toFixed(2)}`;
      return `near ${where} (${geo.radiusKm} km)`;
    }
    case 'base':
    case 'cell_person':
    case 'cell_date':
    case 'cell_option':
    case 'cell_checkbox':
    case 'cell_text':
      return recordPhrase(rule, names);
    case 'size':
      if (rule.op === 'less_than') return `smaller than ${formatSize(bytesOf(rule.value))}`;
      if (rule.op === 'between') {
        const r = bytesRangeOf(rule.value);
        return `between ${formatSize(r.min)} and ${formatSize(r.max)}`;
      }
      return `bigger than ${formatSize(bytesOf(rule.value))}`;
  }
  return '';
}

/** A rule on records: the base field it names leads ("Due this week", "Assignee is you"). */
function recordPhrase(rule: SmartRule, names: SentenceNames): string {
  const column = rule.column ?? '';
  const strings = stringsOf(rule.value);
  if (rule.op === 'is_empty') return `${column} is empty`;
  switch (rule.field) {
    case 'base': {
      const bases = strings.map((id) => folderName(names, id)).join(' or ');
      return rule.op === 'is_not' ? `not in ${bases}` : `in ${bases}`;
    }
    case 'cell_person':
      return `${column} is ${rule.op === 'is_not' ? 'not ' : ''}${people(names, strings)}`;
    case 'cell_date':
      return rule.op === 'is_overdue' ? `${column} is past` : datePhrase(column, rule);
    case 'cell_option':
      return `${column} is ${rule.op === 'is_not' ? 'not ' : ''}"${textOf(rule.value)}"`;
    case 'cell_checkbox':
      return rule.op === 'is_unchecked' ? `${column} is not checked` : `${column} is checked`;
    case 'cell_text':
      return `${column} contains "${textOf(rule.value)}"`;
  }
  return '';
}

export function groupPhrase(group: SmartGroup, names: SentenceNames, top: boolean): string {
  const phrases: string[] = [];
  for (const node of group.rules) {
    const phrase = isGroup(node) ? groupPhrase(node, names, false) : rulePhrase(node, names);
    if (phrase !== '') phrases.push(phrase);
  }
  if (phrases.length === 0) return '';
  if (group.op === 'any') {
    if (phrases.length === 1) return phrases[0] ?? '';
    const joined = phrases.join(' or ');
    return top ? `any of: ${joined}` : `(${joined})`;
  }
  return top ? phrases.join(' · ') : `(${phrases.join(' and ')})`;
}

function showPhrase(show: readonly SmartShowKind[]): string {
  if (show.length === 0) return 'Everything';
  const words = show.map((kind) => SHOW_LABELS[kind]);
  const last = words[words.length - 1] ?? '';
  const text = words.length === 1 ? last : `${words.slice(0, -1).join(', ')} and ${last}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The document in one line. */
export function smartSentence(doc: SmartDoc, names: SentenceNames = {}): string {
  const parts = [showPhrase(doc.show)];
  const rules = groupPhrase(doc.root, names, true);
  if (rules !== '') parts.push(rules);
  if (doc.scope.kind === 'folder') parts.push(`${doc.scope.subtree ? 'in' : 'directly in'} ${folderName(names, doc.scope.folder)}`);
  return parts.join(' · ');
}
