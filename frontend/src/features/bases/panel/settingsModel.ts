/**
 * @file settingsModel.ts
 * @description What a view's and a block's settings in the side panel hold, as pure functions: the parts of a view's settings by its type (a chart's or a pivot's own settings; the layout, fields and colors of the others), which dashboard blocks have settings, and the name a block goes by in the panel's breadcrumb.
 * Used by: the settings panel, its view and block settings, and the dashboard view.
 */
import type { ViewType } from '@/items/bases/types';
import type { DashboardBlock } from '../charts/dashboardBlocks';

/** One part of a view's settings, a section (or, for a chart and a pivot, several) of the panel's one scroll. */
export type SettingsPart = 'chart' | 'pivot' | 'layout' | 'fields' | 'colors';

/** The parts of a view's settings, in the order the panel shows them; none for a form and a dashboard (its blocks have their own). */
export function viewSettingsParts(type: ViewType): SettingsPart[] {
  switch (type) {
    case 'chart':
      return ['chart'];
    case 'pivot':
      return ['pivot'];
    case 'grid':
      return ['fields', 'colors'];
    case 'kanban':
    case 'gallery':
    case 'calendar':
    case 'timeline':
      return ['layout', 'fields', 'colors'];
    default:
      return [];
  }
}

/** Whether a dashboard block has settings to open: a chart's and a pivot's (a note, a slice and an image are edited on the block itself). */
export function hasBlockSettings(block: Pick<DashboardBlock, 'kind'>): boolean {
  return block.kind === 'chart' || block.kind === 'pivot';
}

/** The name of a block in the panel's breadcrumb: a chart's title, else what it is. */
export function blockName(block: Pick<DashboardBlock, 'kind' | 'spec'>): string {
  if (block.kind === 'chart') {
    const title = typeof block.spec === 'object' && block.spec !== null ? (block.spec as { title?: unknown }).title : undefined;
    return typeof title === 'string' && title.trim() ? title.trim() : 'Untitled chart';
  }
  return { pivot: 'Pivot', text: 'Note', slice: 'Grid slice', image: 'Image' }[block.kind];
}
