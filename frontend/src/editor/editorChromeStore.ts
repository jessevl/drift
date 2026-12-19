/**
 * @file editorChromeStore.ts
 * @description What the editor tells the surrounding chrome: whether it has focus, which text marks are active at the caret, and whether blocks can be selected. The phone's format bar and the block-selection bar read it; nothing here is persisted.
 * Based on planneer@a73f6b2:frontend/src/stores/uiStore.ts (isPageEditorFocused, activeTextMarks, canSelectBlocks)
 *
 * Used by: page-editor's phone chrome.
 */
import { create } from 'zustand';

interface EditorChromeState {
  editorFocused: boolean;
  /** Names of the marks active at the caret: `bold`, `italic`, `underline`, `strike`. */
  activeMarks: ReadonlySet<string>;
  canSelectBlocks: boolean;
  setEditorFocused: (focused: boolean) => void;
  setActiveMarks: (marks: ReadonlySet<string>) => void;
  setCanSelectBlocks: (canSelect: boolean) => void;
}

export const useEditorChromeStore = create<EditorChromeState>()((set) => ({
  editorFocused: false,
  activeMarks: new Set<string>(),
  canSelectBlocks: false,
  setEditorFocused: (editorFocused) => set({ editorFocused }),
  setActiveMarks: (activeMarks) => set({ activeMarks }),
  setCanSelectBlocks: (canSelectBlocks) => set({ canSelectBlocks }),
}));
