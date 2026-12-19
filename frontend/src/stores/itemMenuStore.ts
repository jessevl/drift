/**
 * @file itemMenuStore.ts
 * @description Which floating item overlay is open: the context or row menu, the tag picker, or the color picker, for which items and at which point. The overlays are rendered once, by the shell's item overlay host.
 * Based on planneer@a73f6b2:frontend/src/hooks/usePageContextMenu.tsx
 *
 * Used by: rows and tiles (open a menu), the item actions (open a picker), ItemOverlays.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Item } from '@/items/types';
import type { PanelAnchor } from '@/items/ui/anchor';
import type { MenuEntry } from '@/items/ui/MenuList';
import type { NameContext } from '@/items/registry';
import type { RenameSurface } from '@/stores/renameStore';

export type ItemOverlayKind = 'menu' | 'tag' | 'color';

interface ItemOverlay {
  kind: ItemOverlayKind;
  /** The items the overlay acts on. */
  items: Item[];
  anchor: PanelAnchor;
  /** Entries a surface adds above the item's own (the Pages tree's Move up and Move down). */
  extra: MenuEntry[];
  /** Where it was opened from: a rename started from the menu shows its text field there. */
  surface: RenameSurface;
  /** `drive` when opened from one of Drive's file views (names keep their extension); `app` everywhere else. */
  names: NameContext;
  /** The menu of a page that is open in the stage (its docked bar's "..."): the page's own actions lead and the Drive file actions go under More. */
  openPage: boolean;
}

interface OpenOptions {
  openPage?: boolean;
  names?: NameContext;
  extra?: MenuEntry[];
  surface?: RenameSurface;
}

interface ItemMenuState {
  overlay: ItemOverlay | null;
  open: (kind: ItemOverlayKind, items: Item[], anchor: PanelAnchor, options?: OpenOptions) => void;
  close: () => void;
}

export const useItemMenuStore = create<ItemMenuState>()(
  devtools(
    (set) => ({
      overlay: null,
      open: (kind, items, anchor, { extra = [], surface = 'stage', names = 'app', openPage = false } = {}) =>
        set({ overlay: { kind, items, anchor, extra, surface, names, openPage } }, false, 'open'),
      close: () => set({ overlay: null }, false, 'close'),
    }),
    { name: 'ItemMenuStore' },
  ),
);
