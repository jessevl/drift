/**
 * @file viewConfig.ts
 * @description The typed settings of the non-grid views (kanban, gallery, calendar, form, timeline) kept in `view.config`, with readers that fill in defaults from the schema and the starting configuration of a new view of each type. Every view shares the one view model (filter, sorts, groups, hidden fields, colors); only these keys are specific.
 * Used by: the view components, the view tabs, the toolbar.
 */
import type { FormFieldConfig } from '@/items/bases/forms';
import { liveFields, type BaseDoc, type DateBucket, type FieldDef, type ViewDef, type ViewType } from '@/items/bases/types';
import { isColumnField } from './kanbanModel';

export interface KanbanConfig {
  /** The field whose values are the columns: a select, status, checkbox, multi-select, member or date field. */
  groupField: string;
  /** The bucket of a date field's columns. */
  bucket: DateBucket;
  /** A WIP limit per column key: more cards than this shows a warning (never blocks a move). */
  wipLimits: Record<string, number>;
  /** An attachment or page field whose image covers the card ('' for none). */
  coverField: string;
  /** Fields shown on a card besides the title; empty means the first three. */
  cardFields: string[];
  /** Column keys the view hides (the empty "No value" column is `''`). */
  hiddenColumns: string[];
  /** Column keys folded to a thin strip. */
  collapsed: string[];
  /** A manual position per card, written only for cards that were moved by hand (fractional keys, same alphabet as `order`). */
  cardOrder: Record<string, string>;
}

export interface GalleryConfig {
  /** An attachment field whose first image is the cover, or a page field whose linked page's cover is. */
  coverField: string;
  size: 'small' | 'medium' | 'large';
  fit: 'crop' | 'fit';
  cardFields: string[];
}

export type CalendarMode = 'month' | 'week' | 'day';

export interface CalendarConfig {
  /** The date fields drawn as layers; the first one is the one dragging and adding writes. */
  dateFields: string[];
  mode: CalendarMode;
}

export interface FormConfig {
  title: string;
  description: string;
  /** The questions, in order. A field not listed is not asked. */
  fields: FormFieldConfig[];
  submitText: string;
  /** Shown after a response is sent; empty shows "Response recorded." */
  thanks: string;
  /** Whether the thank-you offers "Submit another response". */
  submitAnother: boolean;
  /** A page of the workspace a member is taken to after sending ('' stays on the form). Public forms ignore it. */
  redirectPage: string;
  /** The cap per attached file, in bytes. */
  maxFileSize: number;
}

/** The cap per attached file of a form that sets none, and the largest one it may set (the server's limits). */
export const DEFAULT_FORM_FILE_SIZE = 10 * 1024 * 1024;
export const MAX_FORM_FILE_SIZE = 100 * 1024 * 1024;

export interface TimelineConfig {
  startField: string;
  endField: string;
  /** A relation field to rows of this base whose targets must finish first. */
  dependencyField: string;
  zoom: 'day' | 'week' | 'month' | 'quarter';
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');
const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const live = (doc: BaseDoc, id: string): boolean => Boolean(doc.fields[id] && !doc.fields[id].deleted);
const keepLive = (doc: BaseDoc, ids: string[]): string[] => ids.filter((id) => live(doc, id));

/** The fields a timeline's lanes group by. */
const GROUPABLE = new Set(['status', 'select', 'checkbox', 'member']);
/** The column fields a new board prefers, before multi-select, member and date fields. */
const SIMPLE_COLUMNS = new Set(['status', 'select', 'checkbox']);
const BUCKETS = new Set<string>(['day', 'week', 'month', 'quarter', 'year']);
/** Types a form cannot ask: the server computes them, or they are not typed in. */
const NOT_ASKED = new Set(['formula', 'lookup', 'rollup', 'autoNumber', 'createdTime', 'lastEditedTime', 'createdBy', 'lastEditedBy', 'page', 'item']);
/** Types a public form can ask: nothing that would show the workspace's people, rows or items (the server's publicAskable). */
const PUBLIC_ASKED = new Set(['text', 'longText', 'number', 'checkbox', 'select', 'multiSelect', 'status', 'date', 'rating', 'progress', 'url', 'email', 'phone', 'attachment']);

export const isGroupable = (f: FieldDef): boolean => GROUPABLE.has(f.type);
export const isDateField = (f: FieldDef): boolean => f.type === 'date';
export const isAskable = (f: FieldDef): boolean => !NOT_ASKED.has(f.type);
export const isPublicAskable = (f: FieldDef): boolean => PUBLIC_ASKED.has(f.type) && !f.readOnly;
/** A field a card cover can come from: an attachment's first image, or a linked page's cover. */
export const isCoverField = (f: FieldDef): boolean => f.type === 'attachment' || f.type === 'page';

function defaultColumnField(doc: BaseDoc): string {
  const fields = liveFields(doc).filter(isColumnField);
  return (fields.find((f) => SIMPLE_COLUMNS.has(f.type)) ?? fields[0])?.id ?? '';
}

function numberMap(v: unknown): Record<string, number> {
  if (typeof v !== 'object' || v === null) return {};
  return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0));
}

export function kanbanConfig(doc: BaseDoc, view: ViewDef): KanbanConfig {
  const c = view.config;
  const wanted = asString(c.groupField);
  const field = live(doc, wanted) ? doc.fields[wanted] : undefined;
  const groupField = field && isColumnField(field) ? wanted : defaultColumnField(doc);
  const cover = asString(c.coverField);
  return {
    groupField,
    bucket: typeof c.bucket === 'string' && BUCKETS.has(c.bucket) ? (c.bucket as DateBucket) : 'week',
    wipLimits: numberMap(c.wipLimits),
    coverField: live(doc, cover) && doc.fields[cover] && isCoverField(doc.fields[cover]) ? cover : '',
    cardFields: keepLive(doc, asStrings(c.cardFields)),
    hiddenColumns: asStrings(c.hiddenColumns),
    collapsed: asStrings(c.collapsed),
    cardOrder: typeof c.cardOrder === 'object' && c.cardOrder !== null ? (c.cardOrder as Record<string, string>) : {},
  };
}

export function galleryConfig(doc: BaseDoc, view: ViewDef): GalleryConfig {
  const c = view.config;
  const wanted = asString(c.coverField);
  const chosen = live(doc, wanted) ? doc.fields[wanted] : undefined;
  // An explicit '' means "No cover"; a missing key picks the first attachment field.
  const cover = chosen && isCoverField(chosen) ? wanted : c.coverField === '' ? '' : (liveFields(doc).find((f) => f.type === 'attachment')?.id ?? '');
  return {
    coverField: cover,
    size: c.size === 'small' || c.size === 'large' ? c.size : 'medium',
    fit: c.fit === 'fit' ? 'fit' : 'crop',
    cardFields: keepLive(doc, asStrings(c.cardFields)),
  };
}

export function calendarConfig(doc: BaseDoc, view: ViewDef): CalendarConfig {
  const c = view.config;
  let dateFields = keepLive(doc, asStrings(c.dateFields));
  if (dateFields.length === 0) dateFields = liveFields(doc).filter(isDateField).slice(0, 1).map((f) => f.id);
  return { dateFields, mode: c.mode === 'week' || c.mode === 'day' ? c.mode : 'month' };
}

export function formConfig(doc: BaseDoc, view: ViewDef): FormConfig {
  const c = view.config;
  const listed = Array.isArray(c.fields) ? (c.fields as unknown[]) : null;
  const fields: FormFieldConfig[] = listed
    ? listed.flatMap((x) => (typeof x === 'object' && x !== null && live(doc, asString((x as { id?: unknown }).id)) ? [x as FormFieldConfig] : []))
    : liveFields(doc).filter(isAskable).map((f) => ({ id: f.id }));
  const size = typeof c.maxFileSize === 'number' && c.maxFileSize > 0 ? Math.min(c.maxFileSize, MAX_FORM_FILE_SIZE) : DEFAULT_FORM_FILE_SIZE;
  return {
    title: asString(c.title),
    description: asString(c.description),
    fields,
    submitText: asString(c.submitText) || 'Submit',
    thanks: asString(c.thanks),
    submitAnother: c.submitAnother !== false,
    redirectPage: asString(c.redirectPage),
    maxFileSize: size,
  };
}

export function timelineConfig(doc: BaseDoc, view: ViewDef): TimelineConfig {
  const c = view.config;
  const dates = liveFields(doc).filter(isDateField);
  const pick = (key: string, fallback: string) => (live(doc, asString(c[key])) ? asString(c[key]) : fallback);
  return {
    startField: pick('startField', dates[0]?.id ?? ''),
    endField: pick('endField', dates[1]?.id ?? ''),
    dependencyField: pick('dependencyField', ''),
    zoom: c.zoom === 'day' || c.zoom === 'month' || c.zoom === 'quarter' ? c.zoom : 'week',
  };
}

/** The settings a new view of a type starts with, chosen from the fields the base already has. */
export function defaultViewConfig(doc: BaseDoc, type: ViewType): Record<string, unknown> {
  const fields = liveFields(doc);
  switch (type) {
    case 'kanban':
      return { groupField: defaultColumnField(doc) };
    case 'gallery':
      return { coverField: fields.find((f) => f.type === 'attachment')?.id ?? '', size: 'medium', fit: 'crop' };
    case 'calendar':
      return { dateFields: fields.filter(isDateField).slice(0, 1).map((f) => f.id), mode: 'month' };
    case 'form':
      return { title: '', description: '', fields: fields.filter(isAskable).map((f) => ({ id: f.id })), submitText: 'Submit' };
    case 'timeline': {
      const dates = fields.filter(isDateField);
      return { startField: dates[0]?.id ?? '', endField: dates[1]?.id ?? '', zoom: 'week' };
    }
    default:
      return {};
  }
}
