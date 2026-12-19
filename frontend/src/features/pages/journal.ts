/**
 * @file journal.ts
 * @description Daily notes: finds today's page in the Journal folder (`Pages/Journal/YYYY-MM-DD.dpage`) or makes it from the journal outline, and returns its id. The Journal folder is found on this device, or, while it is empty and so not synced, through the Pages folder's listing on the server.
 * Based on planneer@a73f6b2:frontend/src/stores/pagesStore.ts (daily pages)
 *
 * Used by: the `/pages/today` route and the Pages landing.
 */
import dayjs from 'dayjs';
import { fetchChildren } from '@/api/itemsApi';
import { withExtension } from '@/items/registry';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { JOURNAL_LINES, documentOf } from './templates';

/** The name of a day's journal page, without its extension. */
export function journalNameOf(day: Date = new Date()): string {
  return dayjs(day).format('YYYY-MM-DD');
}

function systemItem(system: string): Item | undefined {
  return Object.values(useItemsStore.getState().byId).find((item) => item.system === system && !item.deleted);
}

/** Finds a system folder among a folder's children on the server (a folder that is empty is not synced to this device). */
async function findSystemChild(parent: string, workspace: string, system: string): Promise<Item | undefined> {
  let cursor: string | null | undefined;
  do {
    const page = await fetchChildren(parent, workspace, { types: ['folder'], limit: 100, ...(cursor ? { cursor } : {}) });
    const found = page.items.find((item) => item.system === system && !item.deleted);
    if (found) return found;
    cursor = page.nextCursor;
  } while (cursor);
  return undefined;
}

async function findJournalFolder(): Promise<Item> {
  const synced = systemItem('journal');
  if (synced) return synced;
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  if (!workspace) throw new Error('The Journal folder is not available yet');
  const pages = systemItem('pages') ?? (await findSystemChild('root', workspace, 'pages'));
  const journal = pages ? await findSystemChild(pages.id, workspace, 'journal') : undefined;
  if (!journal) throw new Error('The Journal folder is not available');
  return journal;
}

/** Today's journal page: the existing one, or a new one from the outline. */
export async function openTodaysJournal(day: Date = new Date()): Promise<Item> {
  const folder = await findJournalFolder();
  const name = withExtension(journalNameOf(day), 'page');
  const store = useItemsStore.getState();
  const existing = Object.values(store.byId).find((item) => item.parent === folder.id && item.name.toLowerCase() === name.toLowerCase() && !item.deleted);
  if (existing) return existing;

  // A day's page that this device does not sync is on the server.
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  if (workspace && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const listing = await fetchChildren(folder.id, workspace, { types: ['page'], limit: 100 });
      const remote = listing.items.find((item) => item.name.toLowerCase() === name.toLowerCase() && !item.deleted);
      if (remote) return remote;
    } catch {
      // Offline or failing: make the page here; the server renames a clash.
    }
  }
  return store.createItem({ type: 'page', name, parent: folder.id, doc: documentOf(JOURNAL_LINES) });
}
