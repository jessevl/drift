/**
 * @file stageStatsStore.ts
 * @description What the open listing says about itself for the hint pills at the bottom left of the stage: how many items it shows, whether more are still to load, and the size of the folder.
 * Based on docs/design/README.md ("Hints")
 *
 * A view that is not a folder listing (Photos, Albums, Memories) publishes a `text` of its own instead: the status line then shows it as it is, so the workspace's totals never pass for the view's.
 * The listing publishes; the stage hints read. Cleared when the listing goes away.
 * Used by: ChildrenView, the Photos views, AppStageStatus.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

interface StageStats {
  /** Items the listing shows, or null when no listing is open. */
  count: number | null;
  /** The folder's whole item count (the "All" pill), whatever filter or search narrows the listing; null when not known. */
  total: number | null;
  /** More items exist on the server than are loaded. */
  hasMore: boolean;
  /** Bytes in the folder (its counter), or null for the workspace root. */
  size: number | null;
  /** The status line's text when the view counts its own things (never the workspace's items), else null. */
  text: string | null;
  publish: (stats: { count: number; hasMore: boolean; size: number | null; total?: number | null }) => void;
  publishText: (text: string) => void;
  clear: () => void;
}

export const useStageStatsStore = create<StageStats>()(
  devtools(
    (set) => ({
      count: null,
      hasMore: false,
      size: null,
      total: null,
      text: null,
      publish: (stats) => {
        const total = stats.total ?? null;
        set((s) => (s.count === stats.count && s.hasMore === stats.hasMore && s.size === stats.size && s.total === total ? s : { ...stats, total }), false, 'publish');
      },
      publishText: (text) => set((s) => (s.text === text ? s : { text }), false, 'publishText'),
      clear: () => set({ count: null, hasMore: false, size: null, total: null, text: null }, false, 'clear'),
    }),
    { name: 'StageStatsStore' },
  ),
);

/** Publishes the status line's text for as long as the calling view is mounted; `null` publishes nothing (a view that only sits behind another). */
export function useStageText(text: string | null): void {
  useEffect(() => {
    if (text !== null) useStageStatsStore.getState().publishText(text);
  }, [text]);
  const active = text !== null;
  useEffect(() => (active ? () => useStageStatsStore.getState().clear() : undefined), [active]);
}
