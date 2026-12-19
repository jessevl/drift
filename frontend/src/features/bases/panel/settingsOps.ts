/**
 * @file settingsOps.ts
 * @description The document changes behind a chart's, a pivot's and a dashboard block's settings: each reads the spec from the document it changes (not from the one on screen), so quick changes in a row all land.
 * Used by: the chart view, the settings panel's view and block settings.
 */
import type { BaseDoc } from '@/items/bases/types';
import { setViewConfig } from '../docOps';
import { readBlocks, type DashboardBlock } from '../charts/dashboardBlocks';
import { defaultChartSpec, readChartSpec, type ChartSpec } from '../charts/chartSpec';
import { defaultPivotSpec, readPivotSpec, type PivotSpec } from '../pivot/pivotSpec';

/** The chart of a chart view, changed; a view without one starts from the default chart. */
export function changeViewChart(doc: BaseDoc, viewId: string, change: (spec: ChartSpec) => ChartSpec): BaseDoc {
  const stored = doc.views[viewId]?.config.chart;
  return setViewConfig(doc, viewId, { chart: change(stored === undefined ? defaultChartSpec(doc) : readChartSpec(doc, stored)) });
}

/** The pivot of a pivot view, changed; a view without one starts from the default pivot. */
export function changeViewPivot(doc: BaseDoc, viewId: string, change: (spec: PivotSpec) => PivotSpec): BaseDoc {
  const stored = doc.views[viewId]?.config.pivot;
  return setViewConfig(doc, viewId, { pivot: change(stored === undefined ? defaultPivotSpec(doc) : readPivotSpec(doc, stored)) });
}

/** One block of a dashboard, changed; a block that is gone leaves the document as it is. */
export function changeBlock(doc: BaseDoc, viewId: string, blockId: string, change: (block: DashboardBlock) => DashboardBlock): BaseDoc {
  const view = doc.views[viewId];
  if (!view) return doc;
  const blocks = readBlocks(view);
  if (!blocks.some((b) => b.id === blockId)) return doc;
  return setViewConfig(doc, viewId, { blocks: blocks.map((b) => (b.id === blockId ? change(b) : b)) });
}

/** A chart block's chart, changed. */
export const changeBlockChart = (doc: BaseDoc, viewId: string, blockId: string, change: (spec: ChartSpec) => ChartSpec): BaseDoc => changeBlock(doc, viewId, blockId, (b) => ({ ...b, spec: change(readChartSpec(doc, b.spec)) }));

/** A pivot block's pivot, changed. */
export const changeBlockPivot = (doc: BaseDoc, viewId: string, blockId: string, change: (spec: PivotSpec) => PivotSpec): BaseDoc => changeBlock(doc, viewId, blockId, (b) => ({ ...b, spec: change(readPivotSpec(doc, b.spec)) }));
