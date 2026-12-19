/**
 * @file reorderPages.ts
 * @description Puts a page before or after a sibling in the Pages tree by writing the `order` values `reorderSiblings` asks for, through the items store so it works offline and syncs.
 * The move gets a toast with Undo, and the same step answers Cmd/Ctrl+Z (`pagesUndo`).
 * Used by: the Pages pane (drag to reorder, Move up and Move down).
 */
import { toastError, toastSuccess } from "@frameer/components";
import { updateItem as updateItemRecord } from "@/api/itemsApi";
import { NotInSyncSetError } from "@/sync/engine";
import { useItemsStore } from "@/stores/itemsStore";
import { registerPageUndo } from "@/stores/pagesUndo";
import { shownName } from "../registry";
import { reorderSiblings, type DropPosition } from "../pageOrder";

/** Writes one page's order through the engine, or through the record API when this device does not hold the page yet (a page just made elsewhere that the tree already shows). */
async function writeOrder(id: string, order: number): Promise<void> {
  try {
    await useItemsStore.getState().updateItem(id, { order });
  } catch (error) {
    if (!(error instanceof NotInSyncSetError)) throw error;
    await updateItemRecord(id, { order });
  }
}

/** Moves `movedId` next to `targetId` among `siblingIds` (the siblings in display order). */
export async function reorderPages(
  siblingIds: readonly string[],
  movedId: string,
  targetId: string,
  position: DropPosition,
): Promise<void> {
  const store = useItemsStore.getState();
  const changes = reorderSiblings(
    siblingIds,
    (id) => store.byId[id]?.order ?? 0,
    movedId,
    targetId,
    position,
  );
  const before = changes.map((change) => ({
    id: change.id,
    order: store.byId[change.id]?.order ?? 0,
  }));
  try {
    await Promise.all(
      changes.map((change) =>
        // A sibling the server no longer has (trashed on another device, still listed here for a moment) must not fail the move of the page that was dragged.
        writeOrder(change.id, change.order).catch((error: unknown) => {
          if (change.id === movedId) throw error;
        }),
      ),
    );
    const moved = store.byId[movedId];
    const undo = registerPageUndo(
      () =>
        void Promise.all(
          before.map((old) => writeOrder(old.id, old.order)),
        ).catch(() => toastError("Could not undo the move")),
    );
    if (changes.length > 0)
      toastSuccess(
        moved
          ? `Moved “${shownName(moved.name, moved.type)}”`
          : "Moved the page",
        undo,
      );
  } catch (error) {
    toastError(
      error instanceof Error ? error.message : "Could not reorder the pages",
    );
  }
}
