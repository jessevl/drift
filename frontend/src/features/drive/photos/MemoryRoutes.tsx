/**
 * @file MemoryRoutes.tsx
 * @description The two memory routes: the story (`/drive/photos/memory/$id`, a route of its own so the back button closes it) and "See all" (`/drive/photos/memories`, every memory as a grid of cards).
 *
 * Used by: the route files drive.photos_.memory.$id.tsx and drive.photos_.memories.tsx.
 */
import { useCallback } from "react";
import { useRouter } from "@tanstack/react-router";
import { toastError, toastSuccess } from "@frameer/components";
import { saveMemoryAsAlbum } from "@/api/memoriesApi";
import { itemHref } from "@/items/hrefs";
import type { MemoryCard } from "@/api/memoriesApi";
import type { Item } from "@/items/types";
import { photosHref } from "@/lib/photosZoom";
import { STAGE_SCROLL, stageScroll } from "@frameer/shell/stageScroll";
import { useMemoriesStore } from "@/stores/memoriesStore";
import { useStageText } from "@/stores/stageStatsStore";
import { usePhotosContextStore } from "@/stores/photosContextStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { AppLink } from "@frameer/shell/AppLink";
import { tripMapHref } from "./map/mapSearch";
import { MemoryCardButton } from "./MemoryCardButton";
import { localTaken } from "./photoFacts";
import { memoryHref } from "./memoryHrefs";
import { MemoryStory } from "./story/MemoryStory";
import { useMemories } from "./useMemories";

const PHOTOS = photosHref("all");

export function MemoryStoryRoute({ id }: { id: string }) {
  const router = useRouter();
  const close = useCallback(() => {
    // Opened from Photos, closing is "back"; a link opened directly has nowhere to go back to.
    if (router.history.canGoBack()) router.history.back();
    else router.history.replace(PHOTOS);
  }, [router]);

  const openInTimeline = useCallback(
    (photo: Item) => {
      usePhotosContextStore.setState({
        focusId: photo.id,
        focusAt: localTaken(photo),
      });
      router.history.replace(photosHref("all", "days"));
    },
    [router],
  );

  const hide = useCallback(() => {
    useMemoriesStore
      .getState()
      .hide(id)
      .then(close, () => toastError("Could not hide this memory."));
  }, [id, close]);

  const saveAlbum = useCallback(() => {
    saveMemoryAsAlbum(id).then(
      (albumId) => {
        toastSuccess("Saved as a smart album");
        router.history.replace(itemHref(albumId));
      },
      () => toastError("Could not save this memory as an album."),
    );
  }, [id, router]);

  return (
    <MemoryStory
      memoryId={id}
      onSaveAlbum={saveAlbum}
      onClose={close}
      onOpenInTimeline={openInTimeline}
      onHide={hide}
      onShowOnMap={(memory) => router.history.push(tripMapHref(memory.startAt, memory.endAt))}
    />
  );
}

export function MemoriesPage() {
  const router = useRouter();
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const memories = useMemories(workspace, true);
  const count = memories.length;
  useStageText(`${count.toLocaleString()} ${count === 1 ? "memory" : "memories"}`);
  const open = (memory: MemoryCard) =>
    router.history.push(memoryHref(memory.id));
  return (
    <section
      aria-labelledby="stage-title"
      {...stageScroll}
      className={`h-full overflow-y-auto ${STAGE_SCROLL}`}
    >
      <div className="flex items-baseline justify-between px-6 pb-3 pt-[18px] max-md:px-3">
        <h1
          id="stage-title"
          className="m-0 text-[21px] font-semibold text-[var(--ink)]"
        >
          Memories
        </h1>
        <AppLink
          href={PHOTOS}
          className="text-[13.5px] font-medium text-[var(--coral-ink)] hover:underline"
        >
          Back to Photos
        </AppLink>
      </div>
      {memories.length === 0 ? (
        <p className="m-0 px-6 py-16 text-center text-sm text-[var(--ink-2)] max-md:px-3">
          Memories appear here when you have photos from this day in earlier
          years, a trip with places, or a month with plenty of photos.
        </p>
      ) : (
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3 px-6 pb-28 max-md:px-3">
          {memories.map((memory) => (
            <li key={memory.id}>
              <MemoryCardButton memory={memory} onOpen={open} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
