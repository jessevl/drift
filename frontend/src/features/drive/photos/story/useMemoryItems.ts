/**
 * @file useMemoryItems.ts
 * @description Loads a memory's photos for the story: the first page when it opens, more pages when the story gets near the end of what is loaded.
 * Used by: MemoryStory.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchMemoryItems,
  type MemorySummary,
} from "@/api/memoriesApi";
import type { Item } from "@/items/types";

export interface MemoryItems {
  memory: MemorySummary | null;
  items: Item[];
  loading: boolean;
  failed: boolean;
  /** Asks for the next page unless one is in flight or there is none. */
  loadMore: () => void;
}

export function useMemoryItems(id: string): MemoryItems {
  const [state, setState] = useState<{
    id: string;
    memory: MemorySummary | null;
    items: Item[];
    cursor: string | null;
    failed: boolean;
  } | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    busy.current = true;
    fetchMemoryItems(id).then(
      (page) => {
        if (!live) return;
        busy.current = false;
        setState({
          id,
          memory: page.memory,
          items: page.items,
          cursor: page.nextCursor,
          failed: false,
        });
      },
      () => {
        if (!live) return;
        busy.current = false;
        setState({ id, memory: null, items: [], cursor: null, failed: true });
      },
    );
    return () => {
      live = false;
    };
  }, [id]);

  const current = state && state.id === id ? state : null;
  const cursor = current?.cursor ?? null;
  const loadMore = useCallback(() => {
    if (!cursor || busy.current) return;
    busy.current = true;
    fetchMemoryItems(id, cursor).then(
      (page) => {
        busy.current = false;
        setState((prev) =>
          prev && prev.id === id
            ? {
                ...prev,
                items: [
                  ...prev.items,
                  ...page.items.filter(
                    (item) => !prev.items.some((known) => known.id === item.id),
                  ),
                ],
                cursor: page.nextCursor,
              }
            : prev,
        );
      },
      () => {
        busy.current = false;
        setState((prev) => (prev ? { ...prev, cursor: null } : prev));
      },
    );
  }, [id, cursor]);

  return {
    memory: current?.memory ?? null,
    items: current?.items ?? [],
    loading: current === null,
    failed: current?.failed ?? false,
    loadMore,
  };
}
