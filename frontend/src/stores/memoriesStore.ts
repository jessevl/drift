/**
 * @file memoriesStore.ts
 * @description The Memories cards per workspace: loaded from the server when Photos or the memories page opens, kept so coming back from a story shows them at once, and trimmed locally when the person hides one.
 * Used by: useMemories (the Photos row and the "See all" page), the story viewer (hide).
 */
import { create } from "zustand";
import { devtools } from "zustand/middleware";
import {
  fetchMemories,
  hideMemory,
  type MemoryCard,
} from "@/api/memoriesApi";

interface MemoriesState {
  /** Top cards by workspace id. */
  top: Record<string, MemoryCard[]>;
  /** Every card by workspace id (the "See all" page). */
  all: Record<string, MemoryCard[]>;
  load: (workspace: string, all: boolean) => Promise<void>;
  /** Hides a memory for the signed-in person; the cards drop it at once and the server call follows. */
  hide: (id: string) => Promise<void>;
}

export const useMemoriesStore = create<MemoriesState>()(
  devtools(
    (set) => ({
      top: {},
      all: {},
      load: async (workspace, all) => {
        try {
          const cards = await fetchMemories(workspace, all);
          set(
            (s) =>
              all
                ? { all: { ...s.all, [workspace]: cards } }
                : { top: { ...s.top, [workspace]: cards } },
            false,
            "load",
          );
        } catch {
          // Memories are a bonus: a failed load leaves the row as it was, and counts as "none" for a first load so Photos does not wait on it.
          set((s) => (all ? (s.all[workspace] ? s : { all: { ...s.all, [workspace]: [] } }) : s.top[workspace] ? s : { top: { ...s.top, [workspace]: [] } }), false, "loadFailed");
        }
      },
      hide: async (id) => {
        const without = (lists: Record<string, MemoryCard[]>) =>
          Object.fromEntries(
            Object.entries(lists).map(([ws, cards]) => [
              ws,
              cards.filter((card) => card.id !== id),
            ]),
          );
        set((s) => ({ top: without(s.top), all: without(s.all) }), false, "hide");
        await hideMemory(id);
      },
    }),
    { name: "memoriesStore" },
  ),
);
