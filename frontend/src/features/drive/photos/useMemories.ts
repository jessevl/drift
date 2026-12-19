/**
 * @file useMemories.ts
 * @description The Memories cards of the Photos view: the top cards of the workspace (or all of them for the "See all" page), loaded when the view opens and kept in the memories store so coming back from a story shows them without a gap.
 * Used by: PhotosView, MemoriesPage.
 */
import { useEffect } from "react";
import type { MemoryCard } from "@/api/memoriesApi";
import { useMemoriesStore } from "@/stores/memoriesStore";

const NONE: MemoryCard[] = [];

export function useMemories(
  workspace: string | null,
  all = false,
): MemoryCard[] {
  const cards = useMemoriesStore((s) =>
    workspace ? (all ? s.all : s.top)[workspace] : undefined,
  );
  useEffect(() => {
    if (workspace) void useMemoriesStore.getState().load(workspace, all);
  }, [workspace, all]);
  return cards ?? NONE;
}

/** True until the first answer for the workspace's top cards is in: Photos holds its first picture until then, so the row does not push the timeline down when it arrives. */
export function useMemoriesPending(workspace: string | null): boolean {
  return useMemoriesStore((s) => workspace !== null && s.top[workspace] === undefined);
}
