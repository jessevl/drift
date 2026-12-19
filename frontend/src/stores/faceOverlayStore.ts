/**
 * @file faceOverlayStore.ts
 * @description The faces Quick Look draws on its photo. Quick Look's Info (the People section) puts here the face boxes of the photo, the one whose name is hovered or focused, and whether "Tag someone" is drawing; the photo viewer reads it for the same item and draws the boxes over the photo with its pan and zoom, reporting a box drawn by hand (or Esc) back through the callbacks.
 * Used by: PeopleInPhoto (in Quick Look), the face overlay on Quick Look's photo.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { FaceBox } from '@/api/facesApi';

export interface FaceOverlay {
  /** The photo the boxes belong to: only its viewer draws them. */
  item: string;
  boxes: readonly { id: string; box: FaceBox }[];
  /** The face whose name is hovered or focused, outlined strongly. */
  focus: string | null;
  /** "Tag someone": a drag on the photo draws a box, and every box shows. */
  drawing: boolean;
  onDraw: (box: FaceBox) => void;
  /** Esc while drawing. */
  onCancel: () => void;
}

interface FaceOverlayState {
  overlay: FaceOverlay | null;
  show: (overlay: FaceOverlay) => void;
  /** Takes the boxes away, if they are still this photo's. */
  clear: (item: string) => void;
}

export const useFaceOverlayStore = create<FaceOverlayState>()(
  devtools(
    (set) => ({
      overlay: null,
      show: (overlay) => set({ overlay }, false, 'show'),
      clear: (item) => set((s) => (s.overlay?.item === item ? { overlay: null } : s), false, 'clear'),
    }),
    { name: 'FaceOverlayStore' },
  ),
);
