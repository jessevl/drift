/**
 * @file convertTypes.ts
 * @description Which field types the server's conversion endpoint can convert between (the families of backend/internal/bases/convert_rules.go): text kinds, number kinds, checkbox, select and status, multi-select, and date.
 * Used by: the field panel, to decide between the conversion preview and a plain type change, and the grid header (the converting badge).
 */
import type { BaseDoc, FieldType } from '@/items/bases/types';

const FAMILIES: readonly (readonly FieldType[])[] = [
  ['text', 'longText', 'url', 'email', 'phone'],
  ['number', 'rating', 'progress'],
  ['checkbox'],
  ['select', 'status'],
  ['multiSelect'],
  ['date'],
];

/** Whether a field of type `from` can be converted to type `to` on the server (the types differ and both have rules). */
export function isConvertible(from: FieldType, to: FieldType): boolean {
  if (from === to) return false;
  const known = (type: FieldType) => FAMILIES.some((family) => family.includes(type));
  return known(from) && known(to);
}

/** The type a conversion of this field started and has not finished (the document's `converting` marks, set by the server), if any. */
export function pendingConversion(doc: BaseDoc, fieldId: string): FieldType | undefined {
  const marks = doc.converting;
  if (typeof marks !== 'object' || marks === null) return undefined;
  const mark = (marks as Record<string, unknown>)[fieldId];
  const to = typeof mark === 'object' && mark !== null ? (mark as { to?: unknown }).to : undefined;
  return typeof to === 'string' ? (to as FieldType) : undefined;
}
