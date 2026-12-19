/**
 * @file linkedImport.ts
 * @description Imports several sheets of one workbook as linked bases: a new folder, one base per sheet, then for each link the person kept a relation field (and its reverse in the other base) and a lookup field for each column a lookup formula filled; the rows go in, and a second pass resolves each linking value to the row with that key and writes the relation cells.
 * Used by: the import wizard.
 */
import { sendRowBatch, type RowOp } from '@/api/baseRowsApi';
import { emptyBaseDoc, type BaseDoc } from '@/items/bases/types';
import { useBaseDocStore } from '@/stores/baseDocStore';
import { useItemsStore } from '@/stores/itemsStore';
import { serializeHLC, tick } from '@/sync/crdt';
import { addField, addReverseRelation } from '../docOps';
import type { ColumnTarget, PlanSchema } from './convert';
import type { ImportClient } from './importClient';
import { keyOf, type LinkProposal } from './linked';
import { runImport, type ImportOutcome } from './runImport';
import type { ReadResult } from './session';
import { initialTargets } from './wizardModel';

/** Relation cells per request of the second pass. */
const LINK_OPS = 500;

export interface LinkedResult {
  folderId: string;
  bases: { sheet: string; baseId: string; outcome: ImportOutcome }[];
  /** Relation cells written by the second pass. */
  linked: number;
}

interface Planned {
  sheet: string;
  read: ReadResult;
  schema: PlanSchema;
  baseId: string;
}

/** The targets of one sheet: as a new base would map it, with the columns that become relations or lookups left to them. */
export function linkedTargets(doc: BaseDoc, sheet: string, read: ReadResult, links: LinkProposal[]): ColumnTarget[] {
  const replaced = new Set(links.flatMap((l) => (l.from === sheet ? [l.col, ...l.lookups.map((x) => x.col)] : [])));
  return initialTargets(doc, read.columns, true).map((t, col) => (col !== 0 && replaced.has(col) ? { kind: 'skip' } : t));
}

/** Runs the linked import. `onProgress` gets a sentence and a fraction. */
export async function runLinkedImport(options: {
  client: ImportClient;
  workspace: string;
  parent: string;
  folderName: string;
  sheets: { sheet: string; read: ReadResult }[];
  links: LinkProposal[];
  onProgress: (stage: string, done: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<LinkedResult> {
  const { client, workspace, sheets, links, onProgress, signal } = options;
  const items = useItemsStore.getState();
  const docs = useBaseDocStore.getState();
  const folder = await items.createItem({ type: 'folder', name: options.folderName, parent: options.parent });

  const planned: Planned[] = [];
  for (const { sheet, read } of sheets) {
    onProgress(`Making the base ${sheet}`, planned.length, sheets.length);
    const fresh = emptyBaseDoc();
    const primary = fresh.fields[fresh.primaryField];
    const doc = primary && read.headers[0] ? { ...fresh, fields: { ...fresh.fields, [fresh.primaryField]: { ...primary, name: read.headers[0] } } } : fresh;
    const schema = await client.call('plan', [sheet, doc, linkedTargets(doc, sheet, read, links)]);
    const base = await items.createItem({ type: 'base', name: sheet, parent: folder.id, doc: schema.doc });
    await docs.ensure(base.id);
    planned.push({ sheet, read, schema, baseId: base.id });
  }
  const bySheet = new Map(planned.map((p) => [p.sheet, p]));

  // Relations, their reverses and the lookups through them.
  const relationOf = new Map<string, string>();
  for (const link of links) {
    const from = bySheet.get(link.from);
    const to = bySheet.get(link.to);
    if (!from || !to) continue;
    const name = link.col === 0 ? link.to : (from.read.headers[link.col] ?? link.to);
    let relationId = '';
    await docs.update(from.baseId, (doc) => {
      const added = addField(doc, name, 'relation', { target: to.baseId, multiple: false });
      relationId = added.id;
      let next = added.doc;
      for (const lookup of link.lookups) {
        const field = to.schema.ids[lookup.valueCol];
        if (field) next = addField(next, from.read.headers[lookup.col] ?? 'Lookup', 'lookup', { relation: added.id, field }).doc;
      }
      return next;
    });
    if (!relationId) continue;
    relationOf.set(link.id, relationId);
    await docs.update(to.baseId, (doc) => addReverseRelation(doc, link.from, relationId, from.baseId));
  }

  const result: LinkedResult = { folderId: folder.id, bases: [], linked: 0 };
  for (const p of planned) {
    if (signal?.aborted) break;
    const outcome = await runImport(p.baseId, workspace, {
      client, sheet: p.sheet, schema: p.schema, name: p.sheet, createdBase: true, wantIds: true, signal,
      onProgress: (done, total) => onProgress(`Importing ${p.sheet}`, done, total),
    });
    result.bases.push({ sheet: p.sheet, baseId: p.baseId, outcome });
  }

  // Second pass: each linking value becomes the id of the row whose key it is.
  const outcomes = new Map(result.bases.map((b) => [b.sheet, b.outcome]));
  for (const link of links) {
    const relationId = relationOf.get(link.id);
    const from = bySheet.get(link.from);
    const fromIds = outcomes.get(link.from)?.ids;
    const toIds = outcomes.get(link.to)?.ids;
    if (!relationId || !from || !fromIds || !toIds || signal?.aborted) continue;
    onProgress(`Linking ${link.from} to ${link.to}`, 0, 1);
    const keys = await client.call('columnText', [link.to, link.keyCol]);
    const target = new Map<string, string>();
    keys.forEach((k, i) => {
      const id = toIds.get(i);
      if (k !== '' && id && !target.has(keyOf(k))) target.set(keyOf(k), id);
    });
    const values = await client.call('columnText', [link.from, link.col]);
    const hlc = serializeHLC(tick());
    let ops: RowOp[] = [];
    const flush = async () => {
      if (ops.length === 0) return;
      const res = await sendRowBatch(from.baseId, ops);
      result.linked += ops.length - res.rejected.length;
      ops = [];
    };
    for (let i = 0; i < values.length; i++) {
      const rowId = fromIds.get(i);
      const targetId = target.get(keyOf(values[i] ?? ''));
      if (!rowId || !targetId) continue;
      ops.push({ op: 'set', id: rowId, cells: { [relationId]: { v: [targetId], hlc } } });
      if (ops.length >= LINK_OPS) await flush();
    }
    await flush();
  }
  return result;
}
