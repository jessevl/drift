/**
 * @file runImport.ts
 * @description Creates the folders and pages of an import plan through the items store, so the import works offline and replays in order: folders with `createItem`, pages with their document, and the subpages of a page through `addSubpage` (which turns the page into a page folder).
 * Used by: MarkdownImportSettings.
 */
import type { Item } from '@/items/types';
import type { ItemUpdates, NewItemInput } from '@/sync/adapter';
import type { ImportNode, ImportPlan } from './markdown';

/** The three store actions the import needs. */
export interface ImportApi {
  createItem: (input: NewItemInput) => Promise<Item>;
  addSubpage: (pageId: string, name: string) => Promise<Item>;
  updateItem: (id: string, updates: ItemUpdates) => Promise<void>;
}

export interface ImportOutcome {
  created: number;
  failed: Array<{ name: string; reason: string }>;
}

const hasContent = (doc: object) => Object.keys(doc).length > 0;

/** Creates the plan inside `destination` (a folder id). A failure of one item is recorded and the rest carries on. */
export async function runImport(plan: ImportPlan, destination: string, api: ImportApi, onProgress?: (done: number) => void): Promise<ImportOutcome> {
  const outcome: ImportOutcome = { created: 0, failed: [] };

  const fail = (node: ImportNode, error: unknown) => {
    outcome.failed.push({ name: node.name, reason: error instanceof Error ? error.message : String(error) });
  };
  const done = () => {
    outcome.created += 1;
    onProgress?.(outcome.created);
  };

  /** `folder` is where a loose item goes; `indexPage` is set below a page, where items are subpages. */
  const create = async (node: ImportNode, folder: string, indexPage: string | null, order: number): Promise<void> => {
    try {
      if (node.kind === 'folder') {
        const created = await api.createItem({ type: 'folder', name: node.name, parent: folder, order });
        done();
        await each(node.children, created.id, null);
        return;
      }
      let page: Item;
      if (indexPage) {
        page = await api.addSubpage(indexPage, node.name);
        if (hasContent(node.doc)) await api.updateItem(page.id, { doc: node.doc, order });
      } else {
        page = await api.createItem({ type: 'page', name: node.name, parent: folder, doc: hasContent(node.doc) ? node.doc : undefined, order });
      }
      done();
      await each(node.children, folder, page.id);
    } catch (error) {
      fail(node, error);
    }
  };

  const each = async (nodes: ImportNode[], folder: string, indexPage: string | null) => {
    // One at a time: names that clash get their " (2)" in a stable order, and the queue replays in the same order.
    for (const [index, node] of nodes.entries()) await create(node, folder, indexPage, index);
  };

  await each(plan.nodes, destination, null);
  return outcome;
}
