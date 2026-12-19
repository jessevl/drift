/**
 * @file taskBulkStore.ts
 * @description Which bulk picker of the task views is open (Due, Tag, Assignee or Priority), for which tasks and where. The bulk bar and the multi-select menu open it; the task collection renders it once.
 * Used by: TaskSelectionPill, the task menu, BulkTaskPicker.
 */
import { create } from 'zustand';
import type { PanelAnchor } from '@/items/ui/anchor';

export type BulkKind = 'due' | 'tag' | 'assignee' | 'priority';

interface TaskBulkState {
  open: { kind: BulkKind; ids: string[]; anchor: PanelAnchor } | null;
  show: (kind: BulkKind, ids: string[], anchor: PanelAnchor) => void;
  close: () => void;
}

export const useTaskBulkStore = create<TaskBulkState>((set) => ({
  open: null,
  show: (kind, ids, anchor) => set({ open: { kind, ids, anchor } }),
  close: () => set({ open: null }),
}));
