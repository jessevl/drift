/**
 * @file useNewThumbnails.ts
 * @description Fills in the pictures of an open timeline while the server still makes thumbnails, as after a big upload: it asks how many are left, and loads the rows of the photos on screen that had none. When an upload ends it has the timeline loaded again, so the new photos are in it.
 * Used by: PhotosView.
 */
import { useEffect, useRef, useState } from "react";
import { fetchItemsByIds } from "@/api/itemsApi";
import { fetchPendingThumbnails } from "@/api/thumbnailsApi";
import { hasThumb } from "@/items/children/thumbSizes";
import type { Item } from "@/items/types";
import { usePhotosContextStore } from "@/stores/photosContextStore";
import { FINISHED, useUploadStore } from "@/stores/uploadStore";

const ASK_EVERY_MS = 5000;
/** After a question that got no answer. */
const ASK_LATER_MS = 30_000;
/** Photos looked up at a time; a screen holds fewer. */
const MOST = 100;

/**
 * `onScreen` are the photos in view. Returns how many thumbnails the server still has to make.
 */
export function useNewThumbnails(workspace: string | null, onScreen: readonly Item[], patchItem: (item: Item) => void): number {
  const [pending, setPending] = useState<{ workspace: string | null; count: number }>({ workspace, count: 0 });
  const uploading = useUploadStore((s) => Object.values(s.tasks).some((task) => !FINISHED.has(task.status)));
  const latest = useRef({ onScreen, patchItem });
  useEffect(() => {
    latest.current = { onScreen, patchItem };
  });

  const wasUploading = useRef(uploading);
  useEffect(() => {
    if (wasUploading.current && !uploading) usePhotosContextStore.getState().changed();
    wasUploading.current = uploading;
  }, [uploading]);

  useEffect(() => {
    if (!workspace) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const fill = async () => {
      const bare = new Map(latest.current.onScreen.filter((item) => !hasThumb(item)).slice(0, MOST).map((item) => [item.id, item]));
      if (bare.size === 0) return;
      for (const fresh of await fetchItemsByIds([...bare.keys()])) {
        const shown = bare.get(fresh.id);
        // Only what the thumbnail brings: the timeline's row knows things about its group that this one does not.
        if (!over && shown && hasThumb(fresh)) latest.current.patchItem({ ...shown, thumbs: fresh.thumbs, thumbHash: fresh.thumbHash, meta: fresh.meta });
      }
    };
    const ask = async () => {
      let next: number | null = ASK_EVERY_MS;
      if (document.visibilityState === "visible") {
        try {
          const count = await fetchPendingThumbnails(workspace);
          if (over) return;
          setPending({ workspace, count });
          await fill();
          if (count === 0 && !uploading) next = null;
        } catch {
          next = ASK_LATER_MS;
        }
      }
      if (!over && next !== null) timer = setTimeout(() => void ask(), next);
    };
    void ask();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [workspace, uploading]);

  return pending.workspace === workspace ? pending.count : 0;
}
