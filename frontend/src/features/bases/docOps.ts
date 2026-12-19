/**
 * @file docOps.ts
 * @description Pure edits of a base document: add, rename, describe, retype, duplicate, place, move and delete fields, edit select options, change what a view hides, freezes, sorts, groups and filters, and add, duplicate, reorder, rename and delete views. Each takes a document and returns the next one; nothing is mutated.
 * Used by: the toolbar, the field menu and field panel, the view tabs and the popovers, through `baseDocStore.update`.
 *
 * Deleting a field leaves a tombstone (`deleted: true`) in the document so a device that was offline cannot bring the
 * column back; the server strips its cells later. A view lists only the fields it changed (hidden, width, pinned); a
 * field a view does not mention is shown.
 */
import { newBaseId, newViewDef, type BaseDoc, type ConditionalColor, type FieldConfig, type FieldDef, type FieldType, type FilterNode, type GroupSpec, type RowHeight, type SelectOption, type SortSpec, type ViewDef, type ViewField, type ViewType } from '@/items/bases/types';
import { defaultViewConfig } from './views/viewConfig';
import { nextHue } from '@frameer/lib/hues';

/** The types a person can add: everything that is typed or chosen, the linked and computed types, and the people fields. */
export const ADDABLE_FIELD_TYPES: { type: FieldType; label: string }[] = [
  { type: 'text', label: 'Text' },
  { type: 'longText', label: 'Long text' },
  { type: 'number', label: 'Number' },
  { type: 'checkbox', label: 'Checkbox' },
  { type: 'select', label: 'Select' },
  { type: 'multiSelect', label: 'Multi-select' },
  { type: 'status', label: 'Status' },
  { type: 'date', label: 'Date' },
  { type: 'rating', label: 'Rating' },
  { type: 'progress', label: 'Progress' },
  { type: 'url', label: 'URL' },
  { type: 'email', label: 'Email' },
  { type: 'phone', label: 'Phone' },
  { type: 'member', label: 'Member' },
  { type: 'attachment', label: 'Attachment' },
  { type: 'page', label: 'Page' },
  { type: 'item', label: 'Item link' },
  { type: 'relation', label: 'Link to another base' },
  { type: 'lookup', label: 'Lookup' },
  { type: 'rollup', label: 'Rollup' },
  { type: 'formula', label: 'Formula' },
  { type: 'autoNumber', label: 'Auto number' },
  { type: 'createdTime', label: 'Created time' },
  { type: 'lastEditedTime', label: 'Last edited time' },
  { type: 'createdBy', label: 'Created by' },
  { type: 'lastEditedBy', label: 'Last edited by' },
];

const DEFAULT_STATUS = [
  { id: 'o_todo', name: 'To do', group: 'todo' as const },
  { id: 'o_doing', name: 'In progress', group: 'doing' as const },
  { id: 'o_done', name: 'Done', group: 'done' as const },
];

/** The configuration a new field of a type starts with. */
export function defaultConfig(type: FieldType): FieldConfig {
  switch (type) {
    case 'status':
      return { options: DEFAULT_STATUS };
    case 'select':
    case 'multiSelect':
      return { options: [] };
    case 'rating':
      return { max: 5 };
    case 'number':
      return { format: 'number' };
    case 'relation':
      return { multiple: true };
    case 'rollup':
      return { agg: 'count' };
    case 'formula':
      return { expression: '' };
    default:
      return {};
  }
}

/** The field ids of a view in display order, hidden ones left out unless asked for. */
export function viewFieldIds(doc: BaseDoc, view: ViewDef, includeHidden = false): string[] {
  const hidden = new Set(view.fields.filter((f) => f.hidden).map((f) => f.id));
  return doc.fieldOrder.filter((id) => {
    const field = doc.fields[id];
    return field && !field.deleted && (includeHidden || !hidden.has(id));
  });
}

export function addField(doc: BaseDoc, name: string, type: FieldType, config: FieldConfig = defaultConfig(type)): { doc: BaseDoc; id: string } {
  const id = newBaseId('f');
  const field: FieldDef = { id, name: name.trim() || 'Field', type, config };
  return { id, doc: { ...doc, fields: { ...doc.fields, [id]: field }, fieldOrder: [...doc.fieldOrder, id] } };
}

function patchField(doc: BaseDoc, id: string, patch: Partial<FieldDef>): BaseDoc {
  const field = doc.fields[id];
  return field ? { ...doc, fields: { ...doc.fields, [id]: { ...field, ...patch } } } : doc;
}

export const renameField = (doc: BaseDoc, id: string, name: string): BaseDoc => patchField(doc, id, { name: name.trim() || doc.fields[id]?.name || 'Field' });
export const setFieldConfig = (doc: BaseDoc, id: string, config: FieldConfig): BaseDoc => patchField(doc, id, { config });
export const setFieldType = (doc: BaseDoc, id: string, type: FieldType): BaseDoc => patchField(doc, id, { type, config: defaultConfig(type) });

/** Sets a field's description (empty removes it); the column header's tooltip and the field panel show it. */
export function setFieldDescription(doc: BaseDoc, id: string, text: string): BaseDoc {
  const field = doc.fields[id];
  if (!field) return doc;
  const next: FieldDef = { ...field, description: text.trim() || undefined };
  if (next.description === undefined) delete next.description;
  return { ...doc, fields: { ...doc.fields, [id]: next } };
}

/** A name not yet used by a live field: the name itself, else "Name (2)", "Name (3)"… */
function freeFieldName(doc: BaseDoc, name: string): string {
  const taken = new Set(Object.values(doc.fields).filter((f) => !f.deleted).map((f) => f.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  let n = 2;
  while (taken.has(`${name} (${n})`.toLowerCase())) n += 1;
  return `${name} (${n})`;
}

/** Copies a field's definition (type, settings, options, description) next to it, under a free name. Cells are not copied, and a copy of a reverse relation is a plain one. */
export function duplicateField(doc: BaseDoc, id: string): { doc: BaseDoc; id: string } {
  const field = doc.fields[id];
  if (!field || field.deleted) return { doc, id };
  const config = { ...field.config };
  delete config.reverseOf;
  const made = addField(doc, freeFieldName(doc, field.name), field.type, config);
  const copy: FieldDef = { ...field, id: made.id, name: made.doc.fields[made.id]?.name ?? field.name, config };
  return { id: made.id, doc: placeField({ ...made.doc, fields: { ...made.doc.fields, [made.id]: copy } }, made.id, { next: id, side: 'right' }) };
}

/** Moves a field to the left or the right of another one in the schema order (Insert left, Insert right, Duplicate). */
export function placeField(doc: BaseDoc, id: string, place: { next: string; side: 'left' | 'right' }): BaseDoc {
  if (id === place.next) return doc;
  const rest = doc.fieldOrder.filter((f) => f !== id);
  const at = rest.indexOf(place.next);
  if (at < 0) return doc;
  return moveField(doc, id, place.side === 'left' ? at : at + 1);
}

/** Makes a field's cells read-only (or editable again) for everyone. */
export const setFieldReadOnly = (doc: BaseDoc, id: string, readOnly: boolean): BaseDoc => patchField(doc, id, { readOnly: readOnly || undefined });

/** Deletes a field (a tombstone). The primary field cannot be deleted. */
export function deleteField(doc: BaseDoc, id: string): BaseDoc {
  if (id === doc.primaryField) return doc;
  const next = patchField(doc, id, { deleted: true });
  // Sorts, groups and filters on a deleted field are dropped from every view.
  const views = Object.fromEntries(Object.entries(next.views).map(([vid, v]) => [vid, { ...v, sorts: v.sorts.filter((s) => s.field !== id), groups: v.groups.filter((g) => g.field !== id), filter: dropFilterField(v.filter, id) }]));
  return { ...next, views };
}

function dropFilterField(node: FilterNode, field: string): FilterNode {
  if ('all' in node) return { all: node.all.filter((c) => !('field' in c) || c.field !== field).map((c) => dropFilterField(c, field)) };
  if ('any' in node) return { any: node.any.filter((c) => !('field' in c) || c.field !== field).map((c) => dropFilterField(c, field)) };
  return node;
}

/** Adds options to a field by name (a paste that named options the field did not have). */
export function addOptions(doc: BaseDoc, fieldId: string, names: string[]): BaseDoc {
  return names.reduce((d, name) => addOption(d, fieldId, name).doc, doc);
}

function patchOptions(doc: BaseDoc, fieldId: string, change: (options: SelectOption[]) => SelectOption[]): BaseDoc {
  const field = doc.fields[fieldId];
  return field ? setFieldConfig(doc, fieldId, { ...field.config, options: change(field.config.options ?? []) }) : doc;
}

/** Changes one option (its name, hue or status group). */
export function setOption(doc: BaseDoc, fieldId: string, optionId: string, patch: Partial<Omit<SelectOption, 'id'>>): BaseDoc {
  return patchOptions(doc, fieldId, (options) => options.map((o) => (o.id === optionId ? { ...o, ...patch, name: (patch.name ?? o.name).trim() || o.name } : o)));
}

/** Moves an option to a position in the field's list. */
export function moveOption(doc: BaseDoc, fieldId: string, optionId: string, toIndex: number): BaseDoc {
  return patchOptions(doc, fieldId, (options) => {
    const option = options.find((o) => o.id === optionId);
    if (!option) return options;
    const rest = options.filter((o) => o.id !== optionId);
    rest.splice(Math.max(0, Math.min(rest.length, toIndex)), 0, option);
    return rest;
  });
}

/** Adds a select option to a field and returns its id. */
export function addOption(doc: BaseDoc, fieldId: string, name: string): { doc: BaseDoc; id: string } {
  const field = doc.fields[fieldId];
  const id = newBaseId('o');
  const options = [...(field?.config.options ?? []), { id, name: name.trim(), color: nextHue((field?.config.options ?? []).map((o) => o.color)) }];
  return { id, doc: setFieldConfig(doc, fieldId, { ...(field?.config ?? {}), options }) };
}

function patchView(doc: BaseDoc, viewId: string, patch: Partial<ViewDef>): BaseDoc {
  const view = doc.views[viewId];
  return view ? { ...doc, views: { ...doc.views, [viewId]: { ...view, ...patch } } } : doc;
}

export const setViewFilter = (doc: BaseDoc, viewId: string, filter: FilterNode): BaseDoc => patchView(doc, viewId, { filter });
export const setViewSorts = (doc: BaseDoc, viewId: string, sorts: SortSpec[]): BaseDoc => patchView(doc, viewId, { sorts });
export const setViewGroups = (doc: BaseDoc, viewId: string, groups: GroupSpec[]): BaseDoc => patchView(doc, viewId, { groups });
export const setRowHeight = (doc: BaseDoc, viewId: string, rowHeight: RowHeight): BaseDoc => patchView(doc, viewId, { rowHeight });

/** Changes how one field shows in a view (hidden, width, pinned, aggregate). */
export function setViewField(doc: BaseDoc, viewId: string, fieldId: string, patch: Partial<Omit<ViewField, 'id'>>): BaseDoc {
  const view = doc.views[viewId];
  if (!view) return doc;
  const existing = view.fields.find((f) => f.id === fieldId);
  const fields = existing ? view.fields.map((f) => (f.id === fieldId ? { ...f, ...patch } : f)) : [...view.fields, { id: fieldId, ...patch }];
  return patchView(doc, viewId, { fields });
}

/** Moves a field to a new position in the schema order. */
export function moveField(doc: BaseDoc, fieldId: string, toIndex: number): BaseDoc {
  const order = doc.fieldOrder.filter((id) => id !== fieldId);
  order.splice(Math.max(0, Math.min(order.length, toIndex)), 0, fieldId);
  return { ...doc, fieldOrder: order };
}

/** Moves a field just before another one (null: to the end), as a dragged column or Fields list row lands. */
export function moveFieldBefore(doc: BaseDoc, fieldId: string, beforeId: string | null): BaseDoc {
  if (fieldId === beforeId) return doc;
  const rest = doc.fieldOrder.filter((id) => id !== fieldId);
  const at = beforeId === null ? rest.length : rest.indexOf(beforeId);
  return moveField(doc, fieldId, at < 0 ? rest.length : at);
}

/** Moves a view's tab to a position in the tab order. */
export function moveView(doc: BaseDoc, viewId: string, toIndex: number): BaseDoc {
  if (!doc.views[viewId]) return doc;
  const order = doc.viewOrder.filter((id) => id !== viewId);
  order.splice(Math.max(0, Math.min(order.length, toIndex)), 0, viewId);
  return { ...doc, viewOrder: order };
}

/** Copies a view with every setting under a new id, unlocked, named "<name> copy", right after the original. */
export function duplicateView(doc: BaseDoc, viewId: string): { doc: BaseDoc; id: string } {
  const view = doc.views[viewId];
  if (!view) return { doc, id: viewId };
  const id = newBaseId('v');
  const copy: Record<string, unknown> = { ...(JSON.parse(JSON.stringify(view)) as ViewDef), id, name: `${view.name} copy` };
  delete copy.locked;
  delete copy.lockedBy;
  const order = [...doc.viewOrder];
  order.splice(order.indexOf(viewId) + 1, 0, id);
  return { id, doc: { ...doc, views: { ...doc.views, [id]: copy as unknown as ViewDef }, viewOrder: order } };
}

export function addView(doc: BaseDoc, name: string, type: ViewType = 'grid'): { doc: BaseDoc; id: string } {
  const id = newBaseId('v');
  const view = { ...newViewDef(id, name.trim() || 'Grid', type), config: defaultViewConfig(doc, type) };
  return { id, doc: { ...doc, views: { ...doc.views, [id]: view }, viewOrder: [...doc.viewOrder, id] } };
}

/** Merges settings into a view's type-specific `config`. */
export const setViewConfig = (doc: BaseDoc, viewId: string, patch: Record<string, unknown>): BaseDoc => {
  const view = doc.views[viewId];
  return view ? patchView(doc, viewId, { config: { ...view.config, ...patch } }) : doc;
};

export const setViewColors = (doc: BaseDoc, viewId: string, colors: ConditionalColor[]): BaseDoc => patchView(doc, viewId, { colors });

export const renameView = (doc: BaseDoc, viewId: string, name: string): BaseDoc => patchView(doc, viewId, { name: name.trim() || doc.views[viewId]?.name || 'View' });

/** Deletes a view; the last view cannot be deleted. */
export function deleteView(doc: BaseDoc, viewId: string): BaseDoc {
  if (doc.viewOrder.length <= 1) return doc;
  const views = { ...doc.views };
  delete views[viewId];
  return { ...doc, views, viewOrder: doc.viewOrder.filter((id) => id !== viewId) };
}

/** The base's one-line description, kept in the document next to the schema (the server keeps keys it does not know). */
export function baseDescription(doc: BaseDoc): string {
  return typeof doc.description === 'string' ? doc.description : '';
}

/** Sets the description; an empty text removes it. */
export function setDescription(doc: BaseDoc, text: string): BaseDoc {
  const next = text.trim();
  if (next === baseDescription(doc)) return doc;
  const rest = { ...doc };
  delete rest.description;
  return next === '' ? rest : { ...rest, description: next };
}

/** Adds the reverse of a relation to the related base's document: a read-only field that lists the rows linking to each of its rows. */
export function addReverseRelation(targetDoc: BaseDoc, name: string, forwardField: string, sourceBase: string): BaseDoc {
  return addField(targetDoc, name, 'relation', { target: sourceBase, reverseOf: forwardField, multiple: true }).doc;
}
