/**
 * @file format.ts
 * @description Cells as text: how a value of each field type reads in a grid cell, a card, the copy clipboard and a CSV, and how typed or pasted text turns back into a value of the field's type.
 * Used by: the grid and the other views, the preview, copy and paste, the export.
 *
 * Display and parsing are one module so they stay inverses: what `cellText` shows, `parseCellText` reads back to the
 * same value in every locale (localeText.ts reads the locale's separators and date order). Numbers honor the field's
 * format (plain, currency, percent), decimals and grouping; dates are ISO strings shown in the viewer's locale in the
 * field's display style; members, related rows and links are written by name.
 */
import { parseDateTime } from '@/lib/table/columnReading';
import { formatIsoDate, parseLocaleDate, parseLocaleNumber, type DateStyle } from './localeText';
import type { CellValue, FieldDef, SelectOption } from './types';

const EMPTY = '';

/** How text is written: the locale (a BCP 47 tag; undefined is the viewer's own). Tests and the round trip pass one. */
export interface TextOptions {
  locale?: string;
}

/**
 * The names behind the ids some cells hold: members (user ids), related rows (row ids of another base) and linked items.
 * The app installs a resolver that reads its stores (cellNames.ts), so the clipboard and exports write names; without
 * one, or for an id it does not know yet, the id itself is written.
 */
export interface CellNames {
  member: (userId: string) => string | undefined;
  row: (baseId: string, rowId: string) => string | undefined;
  item: (itemId: string) => string | undefined;
}

let names: CellNames | null = null;

/** Installs (or with null removes) the resolver of names. */
export function setCellNames(next: CellNames | null): void {
  names = next;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function optionsOf(field: FieldDef): SelectOption[] {
  return field.config.options ?? [];
}

/** A number as the field's format shows it, in the locale (grouping follows it unless the field turns grouping off). */
export function formatNumber(value: number, field: FieldDef, locale?: string): string {
  const decimals = typeof field.config.decimals === 'number' ? Math.max(0, Math.min(10, field.config.decimals)) : undefined;
  const options: Intl.NumberFormatOptions = decimals === undefined ? { maximumFractionDigits: 10 } : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  if (field.config.grouping === false) options.useGrouping = false;
  try {
    if (field.config.format === 'currency') return new Intl.NumberFormat(locale, { ...options, style: 'currency', currency: field.config.currency ?? 'USD', ...(decimals === undefined ? { maximumFractionDigits: 2 } : {}) }).format(value);
    if (field.config.format === 'percent') return new Intl.NumberFormat(locale, { ...options, style: 'percent', ...(decimals === undefined ? { maximumFractionDigits: 2 } : {}) }).format(value / 100);
    return new Intl.NumberFormat(locale, options).format(value);
  } catch {
    return String(value);
  }
}

/** The separator between the two ends of a date range, in display and in pasted text. */
export const RANGE_SEPARATOR = ' – ';

/** A date field's display style (medium unless the field chose another). */
export function dateStyleOf(field: FieldDef): DateStyle {
  const style = field.config.dateFormat;
  return style === 'short' || style === 'long' || style === 'iso' ? style : 'medium';
}

/**
 * An ISO date or datetime (or a `{start, end}` range) as the viewer's locale shows it. `utc` reads a date-time without
 * a zone as UTC (what formulas compute), so it shows in the viewer's zone.
 */
export function formatDate(value: unknown, withTime = false, options: TextOptions & { style?: DateStyle; utc?: boolean } = {}): string {
  const show = (iso: string): string => formatIsoDate(iso, { withTime, style: options.style, locale: options.locale, utc: options.utc });
  if (typeof value === 'string') return show(value);
  if (isRecord(value) && typeof value.start === 'string') return typeof value.end === 'string' && value.end !== '' ? `${show(value.start)}${RANGE_SEPARATOR}${show(value.end)}` : show(value.start);
  return EMPTY;
}

/** An error the server stored for a computed cell (`{"$error": "#DIV/0"}`), or null. */
export function calcError(value: unknown): string | null {
  return isRecord(value) && typeof value.$error === 'string' ? value.$error : null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;

/**
 * The text of a computed cell by its result type: numbers by the field's number format, dates in the viewer's locale
 * and zone (with the time when the field asks for it, in the field's date style), booleans as true or false, lists
 * joined, and an error as its message (`#DIV/0`, `#VALUE: x is not a number`).
 */
function computedText(field: FieldDef, value: CellValue, locale?: string): string {
  const error = calcError(value);
  if (error !== null) return error;
  if (Array.isArray(value)) return value.map((v) => computedText(field, v, locale)).filter((t) => t !== '').join(', ');
  if (typeof value === 'number') return formatNumber(value, field, locale);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const rt = field.config.resultType;
  const dateOptions = { locale, utc: true, style: dateStyleOf(field) };
  if (isRecord(value)) return formatDate(value, field.config.time === true, dateOptions);
  if (typeof value === 'string' && (rt === 'date' || (rt === 'list' && ISO_DATE.test(value)))) return formatDate(value, field.config.time === true, dateOptions);
  return typeof value === 'string' ? value : EMPTY;
}

const idList = (value: CellValue): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : typeof value === 'string' && value !== '' ? [value] : []);

/** The names of the ids a member, relation or link cell holds (the id itself while its name is not known). */
function namesText(field: FieldDef, value: CellValue): string {
  const ids = idList(value);
  const target = typeof field.config.target === 'string' ? field.config.target : '';
  const nameOf = (id: string): string | undefined => {
    if (!names) return undefined;
    if (field.type === 'relation') return names.row(target, id);
    if (field.type === 'item' || field.type === 'page') return names.item(id);
    return names.member(id);
  };
  return ids.map((id) => nameOf(id) || id).join(', ');
}

/** The text of a cell, for display, the clipboard and exports: members, related rows and links by name. */
export function cellText(field: FieldDef, value: CellValue, options: TextOptions = {}): string {
  const { locale } = options;
  if (value === undefined || value === null) return EMPTY;
  if (field.type === 'formula' || field.type === 'lookup' || field.type === 'rollup') return computedText(field, value, locale);
  switch (field.type) {
    case 'checkbox':
      return value === true ? 'true' : EMPTY;
    case 'number':
    case 'autoNumber':
      return typeof value === 'number' ? formatNumber(value, field, locale) : String(value);
    case 'progress':
      return typeof value === 'number' ? `${Math.round(value)}%` : EMPTY;
    case 'rating':
      return typeof value === 'number' ? String(value) : EMPTY;
    case 'select':
    case 'status': {
      const option = optionsOf(field).find((o) => o.id === value);
      return option ? option.name : typeof value === 'string' && value !== '' ? 'Unknown' : EMPTY;
    }
    case 'multiSelect': {
      const ids = Array.isArray(value) ? value : [];
      return ids.map((id) => optionsOf(field).find((o) => o.id === id)?.name ?? 'Unknown').join(', ');
    }
    case 'date':
    case 'createdTime':
    case 'lastEditedTime':
      return formatDate(value, field.config.time === true || field.type !== 'date', { locale, style: field.type === 'date' ? dateStyleOf(field) : undefined });
    case 'attachment':
      return Array.isArray(value) ? value.map((f) => (isRecord(f) && typeof f.name === 'string' ? f.name : '')).filter(Boolean).join(', ') : EMPTY;
    case 'member':
    case 'createdBy':
    case 'lastEditedBy':
    case 'relation':
    case 'item':
    case 'page':
      return namesText(field, value);
    default:
      return typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : EMPTY;
  }
}

/** The result of reading text into a field: the value, or why it does not fit. A null value clears the cell. */
export type ParsedCell = { ok: true; value: CellValue } | { ok: false };

const TRUE = new Set(['true', 'yes', 'y', '1', 'x', '✓', 'checked']);
const FALSE = new Set(['false', 'no', 'n', '0', '', 'unchecked']);

/** Turns text (typed, pasted from a spreadsheet, imported) into a value of the field's type, reading numbers and dates in the locale. Empty text clears. */
export function parseCellText(field: FieldDef, text: string, options: TextOptions = {}): ParsedCell {
  const { locale } = options;
  const trimmed = text.trim();
  const clear: ParsedCell = { ok: true, value: null };
  switch (field.type) {
    case 'checkbox': {
      const lower = trimmed.toLowerCase();
      if (TRUE.has(lower)) return { ok: true, value: true };
      return FALSE.has(lower) ? { ok: true, value: false } : { ok: false };
    }
    case 'number':
    case 'rating':
    case 'progress': {
      if (trimmed === '') return clear;
      // Currency symbols, the locale's grouping and a trailing percent sign do not change the number.
      const n = parseLocaleNumber(trimmed, locale);
      if (n === null) return { ok: false };
      return { ok: true, value: field.type === 'rating' ? Math.max(0, Math.min(field.config.max ?? 5, Math.round(n))) : field.type === 'progress' ? Math.max(0, Math.min(100, n)) : n };
    }
    case 'select':
    case 'status': {
      if (trimmed === '') return clear;
      const option = findOption(field, trimmed);
      return option ? { ok: true, value: option.id } : { ok: false };
    }
    case 'multiSelect': {
      if (trimmed === '') return clear;
      const ids: string[] = [];
      for (const part of splitOptionNames(trimmed)) {
        const option = findOption(field, part);
        if (!option) return { ok: false };
        if (!ids.includes(option.id)) ids.push(option.id);
      }
      return { ok: true, value: ids };
    }
    case 'date': {
      if (trimmed === '') return clear;
      // A range reads back from the text a copy writes ("start – end") and from "start to end"; the spaces keep ISO hyphens whole.
      const ends = trimmed.split(/\s+(?:to|[–—-])\s+/i);
      if (ends.length === 2) {
        const start = toIsoDate(ends[0] ?? '', locale);
        const end = toIsoDate(ends[1] ?? '', locale);
        return start !== null && end !== null ? { ok: true, value: buildDate(field, start, end) } : { ok: false };
      }
      const iso = toIsoDate(trimmed, locale);
      return iso === null ? { ok: false } : { ok: true, value: buildDate(field, iso, null) };
    }
    case 'url':
    case 'email':
    case 'phone':
    case 'text':
    case 'longText':
      return trimmed === '' ? clear : { ok: true, value: field.type === 'text' ? text.replace(/\s*\n\s*/g, ' ').trim() : text };
    default:
      return { ok: false }; // attachments, relations, members, links and computed fields are not typed in
  }
}

/** The option a name (or an id) stands for, ignoring case. */
function findOption(field: FieldDef, name: string): SelectOption | undefined {
  const lower = name.trim().toLowerCase();
  return optionsOf(field).find((o) => o.name.toLowerCase() === lower || o.id === name.trim());
}

/** The option names of a pasted multi-select cell: split on commas and semicolons, blanks dropped. */
function splitOptionNames(text: string): string[] {
  return text.split(/[,;]/).map((p) => p.trim()).filter((p) => p !== '');
}

/** The names in pasted text that are not options of a select, multi-select or status field yet (first spelling kept, no repeats). */
export function missingOptionNames(field: FieldDef, text: string): string[] {
  if (field.type !== 'select' && field.type !== 'status' && field.type !== 'multiSelect') return [];
  const trimmed = text.trim();
  if (trimmed === '') return [];
  const parts = field.type === 'multiSelect' ? splitOptionNames(trimmed) : [trimmed];
  return parts.filter((p, i) => !findOption(field, p) && parts.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i);
}

/**
 * Reads ISO text and dates written in the locale ("01.03.2026", "Mar 1, 2026 10:30") into an ISO date (or datetime), or
 * null. `order` is a locale (the grid's paste and typing) or, for an import column that settled its own day order,
 * whether numeric dates put the month first.
 */
export function toIsoDate(text: string, order?: string | boolean): string | null {
  if (typeof order === 'boolean') {
    const t = text.trim();
    if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(t)) return parseLocaleDate(t);
    return parseDateTime(t, order);
  }
  // A date the locale cannot read may still be unambiguous ("31/01/2026" in en-US): the column reader settles it.
  return parseLocaleDate(text, order) ?? (order === undefined ? parseDateTime(text.trim()) : null);
}

/** The start and optional end of a date cell, which is an ISO string or a `{start, end}` range. */
export function dateParts(value: unknown): { start: string; end?: string } {
  if (typeof value === 'string') return { start: value };
  if (typeof value === 'object' && value !== null) {
    const v = value as { start?: unknown; end?: unknown };
    return { start: typeof v.start === 'string' ? v.start : '', ...(typeof v.end === 'string' ? { end: v.end } : {}) };
  }
  return { start: '' };
}

/** A date cell with a new start (or end), keeping the other end of a range; an empty start clears the cell. */
export function withDatePart(value: unknown, part: 'start' | 'end', next: string | null): unknown {
  const { start, end } = dateParts(value);
  const s = part === 'start' ? next ?? '' : start;
  const e = part === 'end' ? next ?? undefined : end;
  if (s === '') return null;
  return e ? { start: s, end: e } : s;
}

/**
 * The cell value for a start and an optional end, the one rule the grid editor, the panel control and typed text share
 * with the server's conversion: an empty start clears, no or an equal end is a plain date, a reversed range is swapped,
 * and both ends are cut to the field's precision (a day, or a minute with `config.time`).
 */
export function buildDate(field: FieldDef, start: string, end: string | null | undefined): CellValue {
  const size = field.config.time === true ? 16 : 10;
  const from = start.slice(0, size);
  if (from === '') return null;
  const to = (end ?? '').slice(0, size);
  if (to === '' || to === from) return from;
  return to < from ? { start: to, end: from } : { start: from, end: to };
}
