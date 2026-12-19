/**
 * @file useLocalSmartCounts.ts
 * @description Counts smart folders on the device: for the folders whose rules need only what is synced (native items, tags, dates, location, starred) the count is computed from the stores, so it works offline and moves the moment something is edited here. A folder that needs data the device does not hold (files, sizes, text, who opened what) is left to the server.
 * Used by: the sidebar rows (and any place that shows a count).
 */
import { useMemo } from 'react';
import { getCurrentUserId } from '@/api';
import { isGroup, type SmartDoc, type SmartRule, type SmartGroup } from '@/items/smartDoc';
import { useItemStateStore } from '@/stores/itemStateStore';
import { useItemsStore } from '@/stores/itemsStore';
import type { Item } from '@/items/types';
import { canEvaluateLocally, evaluateLocal, type LocalData } from './localEval';

/** Fields over data this device does not keep for every row. */
const NOT_ON_DEVICE = new Set(['opened', 'person']);

function hasField(group: SmartGroup, fields: ReadonlySet<string>): boolean {
  return group.rules.some((node) => (isGroup(node) ? hasField(node, fields) : fields.has((node as SmartRule).field)));
}

/** Whether the device can answer this document by itself. */
export function countsLocally(doc: SmartDoc): boolean {
  return canEvaluateLocally(doc) && !hasField(doc.root, NOT_ON_DEVICE);
}

export interface LocalCountEntry {
  key: string;
  doc: SmartDoc;
}

/** What the device holds, in the shape `evaluateLocal` reads. */
export function localDataOf(byId: Readonly<Record<string, Item>>, states: ReturnType<typeof useItemStateStore.getState>['byItem']): LocalData {
  return {
    items: Object.values(byId).map((item) => ({
      id: item.id,
      type: item.type,
      name: item.name,
      parent: item.parent,
      path: item.path,
      tags: item.tags,
      created: item.created,
      updated: item.updated,
      createdBy: item.createdBy,
      updatedBy: item.updatedBy,
      index: item.index,
      hidden: item.hidden,
      deleted: item.deleted,
    })),
    state: Object.fromEntries(Object.entries(states).map(([id, row]) => [id, { starred: row.starred }])),
  };
}

/** The count of each entry the device can answer, by key. */
export function useLocalSmartCounts(entries: readonly LocalCountEntry[]): Record<string, number> {
  const byId = useItemsStore((s) => s.byId);
  const states = useItemStateStore((s) => s.byItem);

  return useMemo(() => {
    const local = entries.filter((e) => countsLocally(e.doc));
    if (local.length === 0) return {};
    const data = localDataOf(byId, states);
    const ctx = { user: getCurrentUserId() ?? '', now: new Date(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
    const out: Record<string, number> = {};
    for (const entry of local) {
      const result = evaluateLocal(entry.doc, data, ctx);
      if (!result.serverOnly) out[entry.key] = result.ids.length;
    }
    return out;
  }, [entries, byId, states]);
}
