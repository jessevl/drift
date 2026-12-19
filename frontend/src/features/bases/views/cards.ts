/**
 * @file cards.ts
 * @description Helpers of card layouts: which fields a card shows besides its title, and the first image file of an attachment cell (the gallery cover).
 * Used by: the kanban and gallery views.
 */
import { cellOf } from '@/items/bases/evaluate';
import type { BaseDoc, BaseRow, FieldDef } from '@/items/bases/types';

/** The fields a card shows besides its title. */
export function cardFieldsOf(doc: BaseDoc, visible: FieldDef[], chosen: string[], skip: string[] = []): FieldDef[] {
  if (chosen.length > 0) return chosen.flatMap((id) => (doc.fields[id] && !doc.fields[id].deleted ? [doc.fields[id]] : []));
  return visible.filter((f) => f.id !== doc.primaryField && !skip.includes(f.id)).slice(0, 3);
}

interface Attachment {
  blob: string;
  name?: string;
  mime?: string;
}

/** The first image file of an attachment cell. */
export function coverOf(row: BaseRow, field: FieldDef | undefined): Attachment | null {
  if (!field) return null;
  const value = cellOf(row, field);
  if (!Array.isArray(value)) return null;
  const files = value.filter((f): f is Attachment => typeof f === 'object' && f !== null && typeof (f as Attachment).blob === 'string');
  return files.find((f) => (f.mime ?? '').startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(f.name ?? '')) ?? null;
}

