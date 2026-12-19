/**
 * @file selectionStore.ts
 * @description Multi-selection of items and tasks: click, toggle, shift-click ranges, select all in the current container.
 * Ported from planneer@a73f6b2:frontend/src/stores/selectionStore.ts
 *
 * Selections hold `ItemRef`s (`{ type, id }`). The visible order belongs to one container (a folder, a task list); when the
 * container changes the selection clears, so a selection never spans two views. Selection mode is on while anything is
 * selected and can be turned on by hand for touch screens.
 * Used by: the children views, the tree panes, the selection pill, task lists.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { ItemType } from '@/items/types';

/** What can be selected: any item type, or a task record. */
export type SelectableType = ItemType | 'task';

export interface ItemRef {
  type: SelectableType;
  id: string;
}

interface ClickModifiers {
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
}

interface SelectionState {
  /** Selected refs by `type:id`, in the order they were selected. */
  selected: Record<string, ItemRef>;
  /** The container the visible order belongs to (a folder id, `tasks:<list>`, ...). */
  container: string | null;
  /** The refs shown in the container, in order; ranges and select-all use it. */
  visibleOrder: ItemRef[];
  /** The ref clicked last, the anchor of a range. */
  anchor: ItemRef | null;
  /** On while anything is selected, or when switched on by hand. */
  selectionMode: boolean;
  /** Switched on by hand (touch screens): every click toggles. */
  touchMode: boolean;

  setSelectionMode: (enabled: boolean) => void;
  /** Sets the container and its visible order. A different container clears the selection. */
  setVisible: (container: string, refs: ItemRef[]) => void;
  select: (ref: ItemRef, options?: { additive?: boolean }) => void;
  deselect: (ref: ItemRef) => void;
  toggle: (ref: ItemRef) => void;
  /** Replaces the selection with exactly these refs (box selection, shift+arrow ranges). */
  setSelection: (refs: ItemRef[]) => void;
  /** Selects everything between two refs of the visible order (inclusive), keeping what is selected. */
  selectRange: (from: ItemRef, to: ItemRef) => void;
  /** Selects every ref of the current container. */
  selectAll: () => void;
  clearSelection: () => void;
  /** A click with its modifiers: shift selects a range, meta/ctrl (or touch mode) toggles, a plain click selects only the item. */
  handleItemClick: (ref: ItemRef, event: ClickModifiers) => void;
  isSelected: (ref: ItemRef) => boolean;
  getSelected: () => ItemRef[];
}

export const refKey = (ref: ItemRef): string => `${ref.type}:${ref.id}`;

const EMPTY = { selected: {}, anchor: null, selectionMode: false, touchMode: false } as const;

export const useSelectionStore = create<SelectionState>()(
  devtools(
    (set, get) => ({
      selected: {},
      container: null,
      visibleOrder: [],
      anchor: null,
      selectionMode: false,
      touchMode: false,

      setSelectionMode: (enabled) => {
        if (enabled) set({ selectionMode: true, touchMode: true }, false, 'setSelectionMode');
        else set({ ...EMPTY }, false, 'setSelectionMode/off');
      },

      setVisible: (container, refs) => {
        if (container !== get().container) set({ ...EMPTY, container, visibleOrder: refs }, false, 'setVisible/newContainer');
        else set({ visibleOrder: refs }, false, 'setVisible');
      },

      select: (ref, options = {}) => {
        const selected = options.additive ? { ...get().selected } : {};
        selected[refKey(ref)] = ref;
        set({ selected, anchor: ref, selectionMode: true }, false, 'select');
      },

      deselect: (ref) => {
        const selected = { ...get().selected };
        delete selected[refKey(ref)];
        set({ selected, selectionMode: get().touchMode || Object.keys(selected).length > 0 }, false, 'deselect');
      },

      toggle: (ref) => {
        if (get().selected[refKey(ref)]) get().deselect(ref);
        else get().select(ref, { additive: true });
      },

      setSelection: (refs) => {
        if (refs.length === 0) {
          get().clearSelection();
          return;
        }
        set({ selected: Object.fromEntries(refs.map((ref) => [refKey(ref), ref])), selectionMode: true, anchor: get().anchor ?? refs[0] ?? null }, false, 'setSelection');
      },

      selectRange: (from, to) => {
        const { visibleOrder } = get();
        const start = visibleOrder.findIndex((r) => refKey(r) === refKey(from));
        const end = visibleOrder.findIndex((r) => refKey(r) === refKey(to));
        if (start === -1 || end === -1) return;

        const selected = { ...get().selected };
        for (const ref of visibleOrder.slice(Math.min(start, end), Math.max(start, end) + 1)) selected[refKey(ref)] = ref;
        set({ selected, selectionMode: true }, false, 'selectRange');
      },

      selectAll: () => {
        const { visibleOrder } = get();
        set({ selected: Object.fromEntries(visibleOrder.map((ref) => [refKey(ref), ref])), selectionMode: visibleOrder.length > 0 }, false, 'selectAll');
      },

      clearSelection: () => set({ ...EMPTY }, false, 'clearSelection'),

      handleItemClick: (ref, event) => {
        const { anchor, touchMode, selected } = get();

        if (event.shiftKey && anchor) {
          get().selectRange(anchor, ref);
          return;
        }
        if (touchMode || event.metaKey || event.ctrlKey) {
          get().toggle(ref);
          return;
        }
        // A plain click on one of several selected items keeps the selection (the context menu acts on all of them).
        if (selected[refKey(ref)] && Object.keys(selected).length > 1) {
          set({ anchor: ref }, false, 'handleItemClick/keep');
          return;
        }
        get().select(ref);
      },

      isSelected: (ref) => Boolean(get().selected[refKey(ref)]),
      getSelected: () => Object.values(get().selected),
    }),
    { name: 'drift-selection' },
  ),
);

export const selectHasSelection = (state: SelectionState): boolean => Object.keys(state.selected).length > 0;

export const selectSelectionCount = (state: SelectionState): number => Object.keys(state.selected).length;
