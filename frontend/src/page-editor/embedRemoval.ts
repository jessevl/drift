/**
 * @file embedRemoval.ts
 * @description "Delete file too" (product.md, Links and embeds): when the person removes the last embed of an item from the page
 * (Backspace or Delete on it, a deleted range, a cut, the block menu, the embed's own Remove) and nothing else references the
 * item, a toast offers to move the item to the trash too, with the trash's own Undo. Only the person's own edits count: a
 * document from another device, an Undo and a Redo are applied without saving history (remote.ts, slate-history), so they never
 * offer it; a block moved away and back in the same change (a drag) is still on the page and offers nothing. "Elsewhere" is the
 * server's backlinks without this page's own (`?except=`), so the answer does not wait for the page's save to land. Folders,
 * the page itself and the folders it sits in are never offered.
 * Used by: PageSurface.
 */
import { useEffect } from 'react';
import type { Editor, Node } from 'slate';
import { HistoryEditor } from 'slate-history';
import { useToastStore } from '@frameer/components';
import { fetchBacklinks } from '@/api/homeApi';
import { fetchItem } from '@/api/itemsApi';
import { trashItems } from '@/items/actions/operations';
import { isContainerType } from '@/items/registry';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { isBlockElement, isContentElement, isVoidBlock } from './types';

/** How long the offer stays (it is a second thought, not an error). */
const OFFER_MS = 8000;

/** The id of the item a block embeds (a void block keeps its stored `item-embed` element in `value`), or none. */
export function embeddedIds(node: Node): string[] {
  if (!isVoidBlock(node) || !isBlockElement(node)) return [];
  const [element] = node.value ?? [];
  if (!isContentElement(element) || element.type !== 'item-embed') return [];
  const itemId: unknown = element.props?.itemId;
  return typeof itemId === 'string' && itemId !== '' ? [itemId] : [];
}

/** Whether the page may offer to trash the item an embed of it showed. */
export function mayOffer(item: Item | null, pageId: string, pagePath: string): item is Item {
  if (!item || item.id === pageId || isContainerType(item.type)) return false;
  return !pagePath.split('/').includes(item.id);
}

/** Calls `onRemoved` with the items whose last embed on the page one of the person's own edits removed. */
export function watchEmbedRemoval(editor: Editor, onRemoved: (ids: string[]) => void): () => void {
  const { apply } = editor;
  let removed = new Set<string>();
  let queued = false;
  editor.apply = (op) => {
    if (op.type === 'remove_node' && HistoryEditor.isHistoryEditor(editor) && HistoryEditor.isSaving(editor) !== false) {
      for (const id of embeddedIds(op.node)) removed.add(id);
      if (removed.size > 0 && !queued) {
        queued = true;
        // After the whole change: a block a drag removed and inserted again is still on the page.
        queueMicrotask(() => {
          queued = false;
          const left = new Set(editor.children.flatMap(embeddedIds));
          const gone = [...removed].filter((id) => !left.has(id));
          removed = new Set();
          if (gone.length > 0) onRemoved(gone);
        });
      }
    }
    apply(op);
  };
  return () => {
    editor.apply = apply;
  };
}

/** Offers "Delete file too" for an item whose embed left the page, when nothing else references it. */
async function offer(id: string, pageId: string, stillGone: () => boolean): Promise<void> {
  const page = useItemsStore.getState().byId[pageId] ?? (await fetchItem(pageId).catch(() => null));
  const item = useItemsStore.getState().byId[id] ?? (await fetchItem(id).catch(() => null));
  if (!mayOffer(item, pageId, page?.path ?? '') || item.deleted) return;
  const elsewhere = await fetchBacklinks(id, pageId).catch(() => null);
  if (elsewhere === null || elsewhere.length > 0 || !stillGone()) return;
  const toasts = useToastStore.getState();
  const toastId = toasts.addToast({
    type: 'info',
    message: `Removed the embed of “${item.name}”`,
    duration: OFFER_MS,
    action: {
      label: 'Delete file too',
      onClick: () => {
        useToastStore.getState().removeToast(toastId);
        // A cut pasted back in the meantime puts the embed on the page again: then the item stays.
        if (stillGone()) void trashItems([item]);
      },
    },
  });
}

/** Watches the page's editor for removed embeds and offers "Delete file too" (not on a read-only page). */
export function useEmbedRemovalOffer(editor: Editor, pageId: string, readOnly: boolean): void {
  useEffect(() => {
    if (readOnly) return undefined;
    return watchEmbedRemoval(editor, (ids) => {
      for (const id of ids) {
        const stillGone = () => !editor.children.some((block) => embeddedIds(block).includes(id));
        void offer(id, pageId, stillGone);
      }
    });
  }, [editor, pageId, readOnly]);
}
