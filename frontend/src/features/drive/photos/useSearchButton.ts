/**
 * @file useSearchButton.ts
 * @description In Photos the shell's Search buttons (rail, phone tab bar and tools) search photos instead of opening the file palette: when the palette is asked to open by anything but the ⌘K / Ctrl+K shortcut, Photos closes it again before it paints and opens its own field (place, camera, month, file name), which narrows the timeline as you type. The shortcut keeps opening the palette, so files stay one chord away.
 * Used by: PhotosView.
 */
import { useEffect } from 'react';
import { useUIStore } from '@/stores/uiStore';

export function useSearchButton(enabled: boolean, openSearch: () => void) {
  useEffect(() => {
    if (!enabled) return undefined;
    // True from the shortcut's keydown until the task after it, which is when the shell opens the palette.
    let shortcut = false;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        shortcut = true;
        setTimeout(() => {
          shortcut = false;
        }, 0);
      }
    };
    window.addEventListener('keydown', onKey, true);
    const unsubscribe = useUIStore.subscribe((state, previous) => {
      // A palette opened with text or filters (Home's omnibox) is not the Search button.
      if (state.paletteOpen && !previous.paletteOpen && !shortcut && state.paletteQuery === '' && Object.keys(state.paletteFilters).length === 0) {
        useUIStore.getState().setPaletteOpen(false);
        openSearch();
      }
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      unsubscribe();
    };
  }, [enabled, openSearch]);
}
