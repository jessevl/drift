/**
 * @file syncFileItem.ts
 * @description Makes every screen that shows a file agree after its version changed (a restore, its Undo, a saved edit): Quick Look's copy, the Info pane's item (synced or fetched), and the Photos timeline's tile. First the optimistic fields the version list already tells (current version, size, type), at once; then the server's own row, which also carries the new thumbnails, dimensions and times.
 * Used by: restoreFileVersion, the Info pane's Versions card, the photo editor and Quick Look's save.
 */
import { fetchItem } from "@/api/itemsApi";
import type { FileVersion } from "@/api/versionsApi";
import type { Item } from "@/items/types";
import { useItemsStore } from "@/stores/itemsStore";
import { usePhotosContextStore } from "@/stores/photosContextStore";
import { useQuickLookStore } from "@/stores/quickLookStore";
import { useVisitedFoldersStore } from "@/stores/visitedFoldersStore";

/** Where the file's row is held on this device, the first one found. */
function held(id: string): Item | undefined {
  return (
    useQuickLookStore.getState().items.find((i) => i.id === id) ??
    useItemsStore.getState().byId[id] ??
    useVisitedFoldersStore.getState().byId[id] ??
    usePhotosContextStore.getState().origin?.items.find((i) => i.id === id)
  );
}

/** Puts `item` into every store that holds the file. */
export function showFileItem(item: Item): void {
  const quick = useQuickLookStore.getState();
  if (quick.items.some((i) => i.id === item.id)) quick.replaceCurrent(item);
  if (useItemsStore.getState().byId[item.id])
    useItemsStore
      .getState()
      .applyChange({ action: "update", record: item, recordId: item.id });
  if (useVisitedFoldersStore.getState().byId[item.id])
    useVisitedFoldersStore.getState().add([item]);
  usePhotosContextStore.getState().patchItem(item);
}

/** The file as the version list says it is now: a version carries its own size and type; the old thumbnails stay until the row arrives. */
export function withCurrentVersion(
  item: Item,
  list: readonly FileVersion[],
): Item {
  const current = list.find((v) => v.current);
  return current
    ? {
        ...item,
        currentVersion: current.id,
        size: current.size,
        mime: current.mime || item.mime,
      }
    : item;
}

/** After a restore (or its Undo): shows the new current version now, then reconciles with the server's row. */
export function versionsChanged(
  fileId: string,
  list: readonly FileVersion[],
): void {
  const base = held(fileId);
  if (base) showFileItem(withCurrentVersion(base, list));
  const current = list.find((v) => v.current);
  void fetchItem(fileId).then(
    (fresh) => {
      // A later change (another restore) already moved on: the old answer is dropped.
      if (!fresh || (current && fresh.currentVersion !== current.id)) return;
      showFileItem(fresh);
    },
    () => undefined,
  );
}
