/**
 * @file sidePanelConfig.ts
 * @description Which panel the side panel shows in each context, and the registry the panels are added to. Info, Details (tasks) and the base's page register themselves in SidePanel.tsx; every panel is one scroll without tabs.
 * Ported from planneer@a73f6b2:frontend/src/lib/sidepanelConfig.ts
 *
 * A context whose panel nobody has registered shows nothing. Edit PANELS to change what a context shows.
 * Used by: the side panel.
 */
import type { ComponentType } from 'react';
import { isContainerType } from '@/items/registry';
import type { Item } from '@/items/types';
import { viewOfItemType, viewOfPath, type ViewId } from './views';

/** Where the panel is: the view, plus what kind of item is open. */
export type SidePanelContext = 'drive' | 'folder' | 'page' | 'tasks' | 'whiteboard' | 'base' | 'none';

export interface SidePanelDef {
  id: string;
  label: string;
  Component: ComponentType;
  /** The words the docked bar shows above the panel; the item's glyph and name when absent. */
  Heading?: ComponentType;
  /** False: the phone sheet draws no heading row under its title (the label), so a panel whose heading has nothing to add leaves no empty strip. */
  sheetHeading?: false;
}

/** The panel each context shows: every side panel is one scroll without tabs. */
const PANELS: Record<SidePanelContext, string> = {
  none: 'info',
  drive: 'info',
  folder: 'info',
  // A page and a whiteboard use the same one-scroll info pane as the drive: preview, people, properties, a Versions row ("Show all" opens the full list) and a short activity timeline.
  page: 'info',
  whiteboard: 'info',
  tasks: 'details',
  // A base's panel is its own page (About, or the open record).
  base: 'base',
};

const registered = new Map<string, SidePanelDef>();

/** Adds a panel (or replaces the one with the same id). */
export function registerSidePanel(panel: SidePanelDef): void {
  registered.set(panel.id, panel);
}

/** The context from the path and the open item. */
export function resolveSidePanelContext(pathname: string, item?: Item | null): SidePanelContext {
  const view: ViewId = viewOfPath(pathname, item?.type);
  if (item) {
    if (isContainerType(item.type)) return 'folder';
    switch (viewOfItemType(item.type)) {
      case 'pages':
        return 'page';
      case 'tasks':
        return 'tasks';
      case 'whiteboards':
        return 'whiteboard';
      case 'bases':
        return 'base';
      default:
        return 'drive';
    }
  }
  // Photos is part of the drive for the side panel: selected photos show their info.
  if (view === 'drive' || view === 'photos') return 'drive';
  if (view === 'tasks') return 'tasks';
  return 'none';
}

/** The panel of a context, when it is registered. */
export function getSidePanel(context: SidePanelContext): SidePanelDef | undefined {
  return registered.get(PANELS[context]);
}
