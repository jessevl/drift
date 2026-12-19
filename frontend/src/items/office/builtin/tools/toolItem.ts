/**
 * @file toolItem.ts
 * @description One place in an editor's tool row: the tool as the row draws it and what it becomes in the row's More tools menu, or a separator between groups.
 * Used by: ToolRow and the format tool rows (DocxTools, XlsxTools, PptxTools).
 */
import type { ReactNode } from 'react';
import type { MenuEntry } from './menuKit';

export interface ToolItem {
  id: string;
  /** The tool as the row draws it; left out for a separator. */
  node?: ReactNode;
  /** What the tool becomes in the More menu when it leaves the row: one entry, a submenu, or several. */
  more?: MenuEntry[];
  separator?: boolean;
  /** Leaves the row before the others when room runs out: 1 first, then 2… Tools without it leave from the end, after these. */
  drop?: number;
}

/** One separator between groups: an id per place so the row can measure it. */
export const separator = (id: string): ToolItem => ({ id, separator: true });

/** Which separators show when only `shown` tools are in the row: one between two groups that both still have a tool. */
function visibleSeparators(items: ToolItem[], shown: (item: ToolItem) => boolean): Set<string> {
  const out = new Set<string>();
  let before = false;
  let pending: string | null = null;
  for (const item of items) {
    if (item.separator) {
      if (before) pending = item.id;
      continue;
    }
    if (!shown(item)) continue;
    if (pending) out.add(pending);
    pending = null;
    before = true;
  }
  return out;
}

/**
 * The tools that leave the row so the rest fits in `room` pixels (`more` is the room the More button takes once any
 * leave): first those with `drop`, lowest first, then the others from the end. Separators left without a group on one
 * side leave with it.
 */
export function fitTools(items: ToolItem[], widthOf: (id: string) => number, room: number, more: number): Set<string> {
  const hidden = new Set<string>();
  const width = () => {
    const separators = visibleSeparators(items, (item) => !hidden.has(item.id));
    return items.reduce((sum, item) => sum + (item.separator ? (separators.has(item.id) ? widthOf(item.id) : 0) : hidden.has(item.id) ? 0 : widthOf(item.id)), 0);
  };
  if (width() <= room) return hidden;
  const tools = items.filter((item) => !item.separator);
  const order = [...tools.filter((item) => item.drop !== undefined).sort((a, b) => (a.drop ?? 0) - (b.drop ?? 0)), ...tools.filter((item) => item.drop === undefined).reverse()];
  for (const item of order) {
    if (width() + more <= room) break;
    hidden.add(item.id);
  }
  for (const item of items) if (item.separator && !visibleSeparators(items, (i) => !hidden.has(i.id)).has(item.id)) hidden.add(item.id);
  return hidden;
}

/** Whether a select option is the command's current value: Word's options carry their arguments (`{ styleId }`, `{ value }`), the state the value they set. */
export function isCurrent(args: unknown, value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (args !== null && typeof args === 'object') return Object.values(args).some((arg) => arg === value);
  return args === value;
}
