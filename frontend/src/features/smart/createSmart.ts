/**
 * @file createSmart.ts
 * @description Makes a smart folder: in the "Smart folders" home folder (made on first use; the root when the server cannot be reached), with the given rules, then opens its editor with the name selected.
 * Used by: the create menu, a folder's "New smart folder inside", the gallery and the palette's "Save this search".
 */
import { fetchSmartHome } from '@/api/smartApi';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { useSmartDocStore } from '@/stores/smartDocStore';
import { useSmartUiStore } from '@/stores/smartUiStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { emptySmartDoc, type SmartDoc } from '@/items/smartDoc';

export interface NewSmartFolder {
  name?: string;
  doc?: SmartDoc;
  /** Limits the new folder to this folder (and its subfolders). Ignored when a document is given. */
  scopeFolder?: string;
  /** Where the item goes; the Smart folders home when omitted. */
  parent?: string;
}

async function homeFolder(): Promise<string> {
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  if (!workspace) return '';
  try {
    return await fetchSmartHome(workspace);
  } catch {
    return '';
  }
}

/** Creates the smart folder and opens its editor. Returns the new item. */
export async function createSmartFolder(options: NewSmartFolder = {}): Promise<Item> {
  const base = options.doc ?? emptySmartDoc();
  const doc: SmartDoc = options.scopeFolder && !options.doc ? { ...base, scope: { kind: 'folder', folder: options.scopeFolder, subtree: true } } : base;
  const parent = options.parent ?? (await homeFolder());
  const item = await useItemsStore.getState().createItem({ type: 'smart', name: options.name ?? 'New smart folder', parent, doc });
  useSmartDocStore.setState((s) => ({ docs: { ...s.docs, [item.id]: doc } }));
  useSmartUiStore.getState().startEdit(item.id, { focusName: true });
  return item;
}
