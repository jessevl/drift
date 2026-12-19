/**
 * @file wizardModel.ts
 * @description The import wizard's decisions that are not drawing: which kind of file a name is, the first mapping of the columns (an existing field of the same name, a translated formula, a new field of the detected type; empty columns skipped), the columns an update can match on, and the count of rows an import adds.
 * Used by: the import wizard and its steps, the linked import, tests.
 */
import type { BaseDoc, FieldDef, FieldType } from '@/items/bases/types';
import { liveFields } from '@/items/bases/types';
import { matchField, type ColumnTarget } from './convert';
import type { ColumnProfile } from './sheetTable';
import type { SourceKind } from './session';

export function kindOf(name: string): SourceKind | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (['csv', 'tsv', 'txt'].includes(ext)) return 'text';
  if (ext === 'json') return 'json';
  if (['xlsx', 'xls', 'ods'].includes(ext)) return 'xlsx';
  return null;
}

/**
 * First guesses for the mapping: the first column names the records of a new base; an existing field of the same name;
 * a column whose formula translated becomes a formula field; else a new field of the detected type. Empty columns are
 * not imported (no field is made for them) unless the person maps them.
 */
export function initialTargets(doc: BaseDoc, columns: ColumnProfile[], intoNew: boolean): ColumnTarget[] {
  const used = new Set<string>();
  return columns.map((column, col): ColumnTarget => {
    if (intoNew && col === 0) {
      used.add(doc.primaryField);
      return { kind: 'field', fieldId: doc.primaryField };
    }
    if (column.empty) return { kind: 'skip' };
    const match = matchField(doc, column.header);
    if (match && !used.has(match.id)) {
      used.add(match.id);
      return { kind: 'field', fieldId: match.id };
    }
    if (column.formula?.kind === 'formula') return { kind: 'new', name: column.header, type: 'formula', formula: column.formula.formula };
    return { kind: 'new', name: column.header, type: column.detected.type };
  });
}

const KEY_TYPES = new Set<FieldType>(['text', 'number', 'url', 'email', 'phone', 'select', 'status', 'date']);

/** The existing fields an update can match on that a column is mapped to: one value per cell, the server's key types. */
export function keyFields(doc: BaseDoc, targets: ColumnTarget[]): FieldDef[] {
  const mapped = new Set(targets.flatMap((t) => (t.kind === 'field' ? [t.fieldId] : [])));
  return liveFields(doc).filter((f) => mapped.has(f.id) && KEY_TYPES.has(f.type));
}

/** The column mapped to a field, or -1. */
export function columnOf(targets: ColumnTarget[], fieldId: string): number {
  return targets.findIndex((t) => t.kind === 'field' && t.fieldId === fieldId);
}

/** "1,204 rows will be added" counts rows with a value; an empty row adds nothing. */
export function rowsSentence(rows: number, intoNew: boolean, quick: boolean): string {
  const n = `${rows.toLocaleString()}${quick ? '+' : ''}`;
  return `${n} ${rows === 1 ? 'row' : 'rows'} will be added${intoNew ? ' to a new base' : ''}.`;
}
