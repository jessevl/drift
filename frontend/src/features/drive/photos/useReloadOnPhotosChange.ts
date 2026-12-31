/**
 * @file useReloadOnPhotosChange.ts
 * @description Loads the timeline window and the counts again when something changed that the timeline cannot see: a burst's cover was changed or its frames were discarded in Quick Look (photosContextStore.changed).
 * Used by: PhotosView.
 */
import { useEffect, useRef } from "react";
import { usePhotosContextStore } from "@/stores/photosContextStore";
import type { MediaSummaryState } from "./useMediaSummary";
import type { Timeline } from "./useTimeline";

export function useReloadOnPhotosChange(summary: MediaSummaryState, timeline: Timeline, topAt: string): void {
  const revision = usePhotosContextStore((s) => s.revision);
  const counts = usePhotosContextStore((s) => s.countsRevision);
  const seenCounts = useRef(counts);
  // The numbers alone are stale (photos were deleted here, an album got some): the window keeps its place.
  useEffect(() => {
    if (seenCounts.current === counts) return;
    seenCounts.current = counts;
    summary.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [counts]);
  // A photo's row changed in place: its tile shows the new one without a reload.
  const patched = usePhotosContextStore((s) => s.patched);
  useEffect(() => {
    if (patched) timeline.patchItem(patched.item);
    // `patchItem` is stable; only a new patch matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patched]);
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    summary.refresh();
    if (topAt) timeline.jump(topAt.slice(0, 10));
    else timeline.backToLatest(); // an empty timeline has no place to keep
    // Only a new revision reloads; the callbacks and the position are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision]);
}
