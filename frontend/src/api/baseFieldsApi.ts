/**
 * @file baseFieldsApi.ts
 * @description The field endpoints of a base: a dry-run preview of changing a field's type and the rewrite of its cells, and the merge or deletion of a select option with the rewrite of the cells that hold it.
 * Used by: the field menu and the option manager of the bases feature.
 *
 * Contract in docs/api/bases.md (`POST /api/bases/{id}/fields/{fid}/convert`, `POST /api/bases/{id}/fields/{fid}/options`).
 */
import { pb } from './client';
import type { CellValue, FieldType } from '@/items/bases/types';

export interface ConvertSample {
  row: string;
  before: CellValue;
  after: CellValue;
  status: 'converted' | 'failed';
  /** For a cell that did not fit: the text the conversion keeps for it. */
  kept?: string;
}

export interface ConvertResult {
  field: string;
  from: FieldType;
  to: FieldType;
  converted: number;
  unchanged: number;
  failed: number;
  samples: ConvertSample[];
  /** Names of the options a conversion to a choice field creates. */
  newOptions: string[];
  applied: boolean;
  /** Rows the server refused to rewrite (a row over its size limit). */
  rejected?: number;
}

/** Previews (`apply` false) or performs (`apply` true) the conversion of a field to another type. */
export async function convertField(baseId: string, fieldId: string, type: FieldType, apply: boolean): Promise<ConvertResult> {
  return pb.send<ConvertResult>(`/api/bases/${encodeURIComponent(baseId)}/fields/${encodeURIComponent(fieldId)}/convert`, {
    method: 'POST',
    body: { type, apply },
  });
}

/** What happens to an option: merged into another (its cells take the other), or deleted (its cells are cleared and keep its name as text). */
export type OptionRewrite = { op: 'merge'; option: string; into: string } | { op: 'delete'; option: string };

/** Merges or deletes an option of a select, multi-select or status field; the server rewrites the cells and the field. Resolves to how many cells changed. */
export async function rewriteOption(baseId: string, fieldId: string, rewrite: OptionRewrite): Promise<{ rewritten: number }> {
  return pb.send<{ rewritten: number }>(`/api/bases/${encodeURIComponent(baseId)}/fields/${encodeURIComponent(fieldId)}/options`, { method: 'POST', body: rewrite });
}
