/**
 * @file pageVersionStore.ts
 * @description UI state of a page's history: which snapshot is being previewed or compared, the time the activity tab asked the list to focus, whether the person edited the page in this session, and when history last saved it (for the header caption).
 * Used by: the Versions tab, PageBody (preview overlay, caption), the page document hook, the Activity tab.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { PageVersion } from '@/api/pageVersionsApi';

interface Shown {
  itemId: string;
  version: PageVersion;
}

interface PageVersionState {
  /** The snapshot shown read-only in place of the page. */
  preview: Shown | null;
  /** The snapshot being compared with the current page. */
  comparing: Shown | null;
  /** The Activity tab asks the Versions tab to focus the snapshot closest to this time. */
  focus: { itemId: string; at: string } | null;
  /** Pages edited in this session, by id: the leave checkpoint and the caption poll only matter for them. */
  edited: Record<string, true>;
  /** The time of the newest snapshot seen after an edit, by page id (the "Saved to history" caption). */
  savedAt: Record<string, string>;
  openPreview: (itemId: string, version: PageVersion) => void;
  closePreview: () => void;
  openCompare: (itemId: string, version: PageVersion) => void;
  closeCompare: () => void;
  focusTime: (itemId: string, at: string) => void;
  clearFocus: () => void;
  markEdited: (itemId: string) => void;
  noteSaved: (itemId: string, at: string) => void;
}

export const usePageVersionStore = create<PageVersionState>()(
  devtools(
    (set) => ({
      preview: null,
      comparing: null,
      focus: null,
      edited: {},
      savedAt: {},
      openPreview: (itemId, version) => set({ preview: { itemId, version } }, false, 'openPreview'),
      closePreview: () => set({ preview: null }, false, 'closePreview'),
      openCompare: (itemId, version) => set({ comparing: { itemId, version } }, false, 'openCompare'),
      closeCompare: () => set({ comparing: null }, false, 'closeCompare'),
      focusTime: (itemId, at) => set({ focus: { itemId, at } }, false, 'focusTime'),
      clearFocus: () => set({ focus: null }, false, 'clearFocus'),
      markEdited: (itemId) => set((s) => (s.edited[itemId] ? s : { edited: { ...s.edited, [itemId]: true } }), false, 'markEdited'),
      noteSaved: (itemId, at) => set((s) => ({ savedAt: { ...s.savedAt, [itemId]: at } }), false, 'noteSaved'),
    }),
    { name: 'pageVersionStore' },
  ),
);
