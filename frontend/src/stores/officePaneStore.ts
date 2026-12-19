/**
 * @file officePaneStore.ts
 * @description The section pane an open document editor takes over (PowerPoint's slide list): its heading (title and the "+" with its label and action) and the element the pane draws for its content. The editor claims the pane while it is open and portals its list into the element; the shell draws the view's own pane again once it lets go. The element is null while the pane is closed (collapsed, or the floating pane not open), so the editor can show its own list then.
 * Used by: OfficeSectionPane (the shell's pane), PptxSlides (the slide list), PptxPane.
 */
import { create } from 'zustand';

export interface OfficePane {
  title: string;
  /** The heading's "+"; none while the file is read-only. */
  add?: { label: string; run: () => void };
}

interface OfficePaneState {
  pane: OfficePane | null;
  target: HTMLElement | null;
  claim: (pane: OfficePane) => void;
  release: () => void;
  setTarget: (element: HTMLElement | null) => void;
}

export const useOfficePaneStore = create<OfficePaneState>()((set) => ({
  pane: null,
  target: null,
  claim: (pane) => set({ pane }),
  // The target stays: the shell's element sets and clears it as it mounts and unmounts.
  release: () => set({ pane: null }),
  setTarget: (target) => set((state) => (state.target === target ? state : { target })),
}));
