/**
 * @file boardMenuStore.ts
 * @description A request to open a whiteboard's "Export and more" menu at a place. The "..." button lives in the docked bar (the shell draws it from the tools the board registers) while the menu needs the Excalidraw API that only the canvas holds, so the button asks here and the canvas's BoardMenu answers.
 * Used by: WhiteboardView (the bar's button), BoardMenu (the menu).
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { PanelAnchor } from '@/items/ui/anchor';

interface BoardMenuState {
  /** Where the menu was asked to open; the menu clears it once it has taken it. */
  request: PanelAnchor | null;
  ask: (anchor: PanelAnchor) => void;
  clear: () => void;
}

export const useBoardMenuStore = create<BoardMenuState>()(
  devtools(
    (set) => ({
      request: null,
      ask: (anchor) => set({ request: anchor }, false, 'ask'),
      clear: () => set({ request: null }, false, 'clear'),
    }),
    { name: 'BoardMenuStore' },
  ),
);
