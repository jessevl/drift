/**
 * @file BlockSettings.tsx
 * @description The settings of one dashboard block in the side panel: a chart block's chart settings or a pivot block's pivot settings, as one scroll of sections. Each change is written to the block in the dashboard's `config.blocks` at once, as the popover it replaces did.
 * Used by: the settings panel.
 */
import type { BaseDoc } from '@/items/bases/types';
import { ChartSettings } from '../charts/ChartSettings';
import { readChartSpec } from '../charts/chartSpec';
import type { DashboardBlock } from '../charts/dashboardBlocks';
import { PivotSettings } from '../pivot/PivotSettings';
import { readPivotSpec } from '../pivot/pivotSpec';
import { changeBlockChart, changeBlockPivot } from './settingsOps';

interface Props {
  doc: BaseDoc;
  viewId: string;
  block: DashboardBlock;
  update: (change: (doc: BaseDoc) => BaseDoc) => void;
}

export function BlockSettings({ doc, viewId, block, update }: Props) {
  if (block.kind === 'chart') return <ChartSettings doc={doc} spec={readChartSpec(doc, block.spec)} onChange={(fn) => update((d) => changeBlockChart(d, viewId, block.id, fn))} />;
  if (block.kind === 'pivot') return <PivotSettings doc={doc} spec={readPivotSpec(doc, block.spec)} onChange={(fn) => update((d) => changeBlockPivot(d, viewId, block.id, fn))} />;
  return null;
}
