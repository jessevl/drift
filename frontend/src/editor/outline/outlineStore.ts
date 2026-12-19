/**
 * @file outlineStore.ts
 * @description The outline of the page that is open, published by its editor and read by the outline rail. It holds one page's headings; a page that closes clears its own.
 *
 * Used by: page-editor's PageSurface (publish), the outline rail.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import type { DocumentSource } from '@/editor/documentSource';
import { outlineOf, sameOutline, type OutlineEntry } from './outline';

interface OutlineState {
  itemId: string | null;
  entries: readonly OutlineEntry[];
  publish: (itemId: string, entries: readonly OutlineEntry[]) => void;
  clear: (itemId: string) => void;
}

export const useOutlineStore = create<OutlineState>()((set, get) => ({
  itemId: null,
  entries: [],
  publish: (itemId, entries) => {
    const state = get();
    if (state.itemId === itemId && sameOutline(state.entries, entries)) return;
    set({ itemId, entries });
  },
  clear: (itemId) => {
    if (get().itemId === itemId) set({ itemId: null, entries: [] });
  },
}));

/** Keeps the store in step with the editor's headings: once when it mounts, then on each change. `source` must be stable. */
export function usePublishOutline(source: DocumentSource, itemId: string): void {
  useEffect(() => {
    const publish = () => useOutlineStore.getState().publish(itemId, outlineOf(source.read()));
    publish();
    const stop = source.subscribe(publish);
    return () => {
      stop();
      useOutlineStore.getState().clear(itemId);
    };
  }, [source, itemId]);
}
