/**
 * @file linked.ts
 * @description Finds the links between the sheets of one workbook, so they import as linked bases: a column whose values are, for at least 90 percent, keys of another sheet (a column of unique values), or the key a VLOOKUP, XLOOKUP or INDEX/MATCH formula looks up in another sheet. Each link becomes a relation (and its reverse), and each lookup column a lookup field through it.
 * Used by: the import session (proposals) and the linked import (key matching).
 */
import type { ColumnProfile } from './sheetTable';
import { textOf } from './detect';
import type { Table } from './tabular';

/** At least this share of a column's values must be keys of the other sheet. */
export const LINK_SHARE = 0.9;

export interface LinkProposal {
  id: string;
  /** The sheet whose column links, the column, and the sheet and key column it links to (table columns). */
  from: string;
  col: number;
  to: string;
  keyCol: number;
  /** Columns of `from` that a lookup formula filled from `to`'s column `valueCol`. */
  lookups: { col: number; valueCol: number }[];
  /** The share of the column's values that are keys of `to`. */
  share: number;
  reason: 'values' | 'formula';
}

export interface LinkSheet {
  name: string;
  table: Table;
  columns: ColumnProfile[];
  /** The sheet column of table column 0, to place a formula's columns. */
  firstCol: number;
}

/** How a key compares: trimmed, case ignored. */
export const keyOf = (value: string): string => value.trim().toLowerCase();

function columnValues(table: Table, col: number): string[] {
  const out: string[] = [];
  for (const row of table.rows) {
    const v = keyOf(textOf(row[col] ?? null));
    if (v !== '') out.push(v);
  }
  return out;
}

/** The columns of a sheet whose values are unique (and not all numbers counting up from 1, which any list has). */
function keyColumns(sheet: LinkSheet): Map<number, Set<string>> {
  const out = new Map<number, Set<string>>();
  sheet.columns.forEach((profile, col) => {
    if (profile.empty || profile.formula) return;
    const values = columnValues(sheet.table, col);
    const set = new Set(values);
    if (values.length < 2 || set.size !== values.length) return;
    out.set(col, set);
  });
  return out;
}

const singular = (s: string) => keyOf(s).replace(/(ies)$/, 'y').replace(/s$/, '');

/** Whether a column of numbers plausibly names the other sheet ("Client ID" for "Clients"), since numbers match too easily. */
function namesSheet(header: string, sheet: LinkSheet, keyCol: number): boolean {
  const h = keyOf(header);
  return h.includes(singular(sheet.name)) || h === keyOf(sheet.table.headers[keyCol] ?? '');
}

/** Proposes the links between the given sheets. */
export function proposeLinks(sheets: LinkSheet[]): LinkProposal[] {
  const keys = new Map(sheets.map((s) => [s.name, keyColumns(s)]));
  const byId = new Map<string, LinkProposal>();
  const add = (p: Omit<LinkProposal, 'id' | 'lookups'>, lookup?: { col: number; valueCol: number }) => {
    const id = `${p.from}:${p.col}>${p.to}`;
    const existing = byId.get(id);
    if (existing) {
      if (lookup) existing.lookups.push(lookup);
      if (p.reason === 'formula') existing.reason = 'formula';
      return;
    }
    byId.set(id, { ...p, id, lookups: lookup ? [lookup] : [] });
  };
  for (const sheet of sheets) {
    // Lookup formulas name their link.
    sheet.columns.forEach((profile, col) => {
      const f = profile.formula;
      if (f?.kind !== 'lookup') return;
      const target = sheets.find((s) => s.name === f.sheet);
      if (!target || target === sheet) return;
      const keyCol = f.matchCol - target.firstCol;
      const valueCol = f.valueCol - target.firstCol;
      if (keyCol < 0 || keyCol >= target.table.headers.length || valueCol < 0 || valueCol >= target.table.headers.length) return;
      add({ from: sheet.name, col: f.keyCol, to: target.name, keyCol, share: 1, reason: 'formula' }, { col, valueCol });
    });
    // Columns whose values are keys of another sheet.
    sheet.columns.forEach((profile, col) => {
      if (profile.empty || profile.formula || col === 0) return;
      const values = columnValues(sheet.table, col);
      if (values.length === 0) return;
      let best: Omit<LinkProposal, 'id' | 'lookups'> | null = null;
      for (const target of sheets) {
        if (target === sheet) continue;
        for (const [keyCol, set] of keys.get(target.name) ?? []) {
          if (profile.detected.type === 'number' && !namesSheet(profile.header, target, keyCol)) continue;
          const share = values.filter((v) => set.has(v)).length / values.length;
          if (share >= LINK_SHARE && (!best || share > best.share)) best = { from: sheet.name, col, to: target.name, keyCol, share, reason: 'values' };
        }
      }
      if (best) add(best);
    });
  }
  return [...byId.values()];
}
