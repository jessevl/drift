/**
 * @file ChildrenContext.ts
 * @description What the rows and tiles of every mode share: the view settings, the selection, the active item, and the handlers for clicks, menus and drags. Modes read it instead of taking a dozen props each.
 * Used by: ChildrenView and the mode components.
 */
import { createContext, useContext, type KeyboardEvent } from 'react';
import type { NameContext } from '@/items/registry';
import type { Item } from '@/items/types';
import type { ResolvedView } from '@/items/viewSettings';
import type { DragSourceProps } from '@/items/dnd/useItemDnd';
import type { PanelAnchor } from '@/items/ui/anchor';

export interface ChildrenContextValue {
  containerId: string;
  /** `drive` in Drive's file views (extensions shown, dimmed), `app` elsewhere (native extensions hidden). */
  names: NameContext;
  view: ResolvedView;
  /** Ids of the selected items. */
  selected: ReadonlySet<string>;
  /** The item the keyboard is on (`aria-activedescendant`). */
  activeId: string | null;
  /** Ids the user starred. */
  starred: ReadonlySet<string>;
  /** The clock for relative dates, fixed per render pass. */
  now: number;
  /** A click on a row or tile: selects (with Shift and Cmd/Ctrl for ranges and toggles). */
  click: (item: Item, event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }) => void;
  /** Double click or Enter. */
  open: (item: Item) => void;
  /** Opens the item menu: at the pointer (a right click) or under a button (the `…`). */
  openMenu: (item: Item, anchor: PanelAnchor) => void;
  /** The hover actions of a row. */
  toggleStar: (item: Item) => void;
  share: (item: Item) => void;
  /** The round checkbox. */
  toggle: (item: Item) => void;
  dragSource: (item: Item) => DragSourceProps;
}

/** What the grid element of every mode carries: focus, the active item and the keys. */
export interface GridProps {
  role: 'grid';
  tabIndex: 0;
  'aria-label': string;
  'aria-multiselectable': true;
  'aria-activedescendant': string | undefined;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

export const ChildrenContext = createContext<ChildrenContextValue | null>(null);

export function useChildren(): ChildrenContextValue {
  const value = useContext(ChildrenContext);
  if (!value) throw new Error('useChildren must be used inside a ChildrenView');
  return value;
}

/** The DOM id of an item's row or tile, for `aria-activedescendant`. */
export const itemDomId = (id: string): string => `child-${id}`;
