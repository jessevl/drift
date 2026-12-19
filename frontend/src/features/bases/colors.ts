/**
 * @file colors.ts
 * @description Conditional colors of a view: the ten hues (Frameer's lib/hues.ts, no hex), and a hook that returns, for a row (and a field), the color of the first rule that matches. Rules target a whole row (a grid row, a card, a calendar chip) or one cell. Color scales and data bars are colorScales.ts.
 * Used by: the grid, the kanban, gallery, calendar and timeline views, the Color panel.
 */
import { useMemo, type CSSProperties } from 'react';
import { getCurrentUserId } from '@/api/client';
import { getTodayISO } from '@/lib/dateUtils';
import { hueChipStyle, toHue } from '@frameer/lib/hues';
import { activeFilter, filterCount, matchesFilter } from '@/items/bases/evaluate';
import type { BaseDoc, BaseRow, ConditionalColor, ViewDef } from '@/items/bases/types';

/** The background and text color of a stored color (a hue name, or an older palette name or hex); undefined when there is none. */
export function colorStyle(token: string): CSSProperties | undefined {
  const hue = toHue(token);
  return hue ? hueChipStyle(hue) : undefined;
}

export interface RowColors {
  /** The color of a whole row or card. */
  row: (row: BaseRow) => CSSProperties | undefined;
  /** The color of one cell, falling back to nothing (the row color is drawn by the row). */
  cell: (row: BaseRow, fieldId: string) => CSSProperties | undefined;
}

const NONE: RowColors = { row: () => undefined, cell: () => undefined };

/** Reads the view's rules once per change of the rules or the schema. */
export function useRowColors(doc: BaseDoc, view: ViewDef): RowColors {
  const rules = view.colors;
  return useMemo(() => {
    if (rules.length === 0) return NONE;
    const ctx = { doc, me: getCurrentUserId() ?? '', today: getTodayISO() };
    // A rule with no finished condition colors nothing (an empty filter would match every row).
    const prepared = rules.filter((rule: ConditionalColor) => (rule.kind ?? 'filter') === 'filter').map((rule) => ({ rule, filter: activeFilter(rule.filter, doc) })).filter((p) => filterCount(p.filter) > 0);
    const firstMatch = (row: BaseRow, target: ConditionalColor['target'], fieldId?: string) =>
      prepared.find((p) => p.rule.target === target && (target === 'row' || p.rule.field === fieldId) && matchesFilter(row, p.filter, ctx));
    return {
      row: (row) => {
        const hit = firstMatch(row, 'row');
        return hit ? colorStyle(hit.rule.color) : undefined;
      },
      cell: (row, fieldId) => {
        const hit = firstMatch(row, 'cell', fieldId);
        return hit ? colorStyle(hit.rule.color) : undefined;
      },
    };
  }, [rules, doc]);
}
