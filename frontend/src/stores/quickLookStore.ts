/**
 * @file quickLookStore.ts
 * @description Quick Look's state: the items it can step through (the folder listing it was opened from), the one shown, and what to do on close. The list is a snapshot taken at open, so the filmstrip does not shift while the user looks.
 * Used by: the listings (open on Space and double click), the item menu, and the Quick Look host.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Item } from '@/items/types';

interface OpenOptions {
  /** Called with the id of the item shown last, after Quick Look closed (a listing makes it the active row). */
  onClose?: (lastId: string) => void;
  /** Open with the version scrubber showing. */
  history?: boolean;
  /** The list is a window of a longer one (the Photos timeline): no "n of N". */
  partial?: boolean;
}

interface QuickLookState {
  items: Item[];
  index: number;
  open: boolean;
  /** Where focus goes back to. */
  returnTo: HTMLElement | null;
  onClose: ((lastId: string) => void) | null;
  /** The scrubber is showing when Quick Look opens (it can be toggled there). */
  history: boolean;
  /** The list is a window of a longer one, so its length is not the total. */
  partial: boolean;
  /** What the shown viewer adds to the filmstrip's count ("Page 1 of 4"), or null. */
  detail: string | null;
  setDetail: (detail: string | null) => void;
  openFor: (items: readonly Item[], id: string, options?: OpenOptions) => void;
  /** Sets what closing does, for a Quick Look that was opened before its route could say. */
  setOnClose: (onClose: ((lastId: string) => void) | null) => void;
  close: () => void;
  /** Moves by `delta` items, stopping at the ends. */
  /** Swaps an item in the list for another view of itself (a file as of an older version) without moving the filmstrip. */
  replaceCurrent: (item: Item) => void;
  /** Takes an item out of the list (it was deleted): the next one shows, or the last, and Quick Look closes when none is left. */
  removeItem: (id: string) => void;
  step: (delta: number) => void;
  goTo: (index: number) => void;
}

export const useQuickLookStore = create<QuickLookState>()(
  devtools(
    (set, get) => ({
      items: [],
      index: 0,
      open: false,
      returnTo: null,
      onClose: null,
      history: false,
      partial: false,
      detail: null,
      setDetail: (detail) => set({ detail }, false, 'setDetail'),
      setOnClose: (onClose) => set({ onClose }, false, 'setOnClose'),
      openFor: (all, id, options) => {
        // The arrows and the strip step through everything listed, folders too: a folder shows what it holds.
        const items = [...all];
        const index = items.findIndex((item) => item.id === id);
        if (index < 0) return;
        set(
          { items, index, open: true, returnTo: document.activeElement instanceof HTMLElement ? document.activeElement : null, onClose: options?.onClose ?? null, history: options?.history ?? false, partial: options?.partial ?? false },
          false,
          'openFor',
        );
      },
      close: () => {
        const { items, index, returnTo, onClose, open } = get();
        if (!open) return;
        set({ open: false, items: [], returnTo: null, onClose: null, detail: null }, false, 'close');
        const last = items[index];
        if (last) onClose?.(last.id);
        // After the listing re-rendered with its active row: focus goes back to where Quick Look was opened from.
        queueMicrotask(() => returnTo?.isConnected && returnTo.focus({ preventScroll: true }));
      },
      replaceCurrent: (item) => set((s) => ({ items: s.items.map((current) => (current.id === item.id ? item : current)) }), false, 'replaceCurrent'),
      removeItem: (id) => {
        const { items, index } = get();
        const at = items.findIndex((item) => item.id === id);
        if (at < 0) return;
        const rest = items.filter((item) => item.id !== id);
        if (rest.length === 0) {
          get().close();
          return;
        }
        set({ items: rest, index: Math.min(rest.length - 1, at < index ? index - 1 : index) }, false, 'removeItem');
      },
      step: (delta) => set((s) => ({ index: Math.min(s.items.length - 1, Math.max(0, s.index + delta)) }), false, 'step'),
      goTo: (index) => set((s) => ({ index: Math.min(s.items.length - 1, Math.max(0, index)) }), false, 'goTo'),
    }),
    { name: 'QuickLookStore' },
  ),
);
