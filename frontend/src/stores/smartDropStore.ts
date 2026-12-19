/**
 * @file smartDropStore.ts
 * @description What dropping on a smart folder would do, while a drag hovers over one: the sentence the drop hint shows ("It's tagged tax, so it matches. Its location doesn't change.") and whether the drop is refused.
 * Used by: the smart folder drop targets and the drop hint.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

interface SmartDropState {
  /** The smart folder the pointer is over. */
  key: string | null;
  sentence: string;
  refused: boolean;
  show: (key: string, sentence: string, refused: boolean) => void;
  clear: () => void;
}

export const useSmartDropStore = create<SmartDropState>()(
  devtools(
    (set) => ({
      key: null,
      sentence: '',
      refused: false,
      show: (key, sentence, refused) => set({ key, sentence, refused }, false, 'show'),
      clear: () => set({ key: null, sentence: '', refused: false }, false, 'clear'),
    }),
    { name: 'SmartDropStore' },
  ),
);
