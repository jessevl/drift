/**
 * @file SettingsPanel.tsx
 * @description The side panel stepping into a view's or a dashboard block's settings, as FieldPanel steps into a field: a back arrow, "Base › <view or block name>", then one scroll of the settings' sections (ViewSettings, BlockSettings). Esc or the arrow returns to what the panel showed before (the open record, else About this base); a view or block that is gone, or a view with nothing to set, returns by itself. The panel is wide while it shows settings. It loads lazily, with the chart and pivot settings in it.
 * Used by: the base side panel.
 */
import { useEffect, useMemo } from 'react';
import type { BaseDoc } from '@/items/bases/types';
import { useBaseRecordStore, type OpenSettings } from '@/stores/baseRecordStore';
import { readBlocks } from '../charts/dashboardBlocks';
import { useRowActions } from '../grid/useRowActions';
import { BlockSettings } from './BlockSettings';
import { blockName, hasBlockSettings, viewSettingsParts } from './settingsModel';
import { SubPanelHeader } from './SubPanel';
import { useSubPanel } from './useSubPanel';
import { ViewSettings } from './ViewSettings';

interface Props {
  baseId: string;
  baseName: string;
  doc: BaseDoc;
  open: OpenSettings;
}

export function SettingsPanel({ baseId, baseName, doc, open }: Props) {
  const backToRecord = useBaseRecordStore((s) => s.openRowId !== null);
  const closeSettings = useBaseRecordStore((s) => s.closeSettings);
  const update = useRowActions(baseId).updateDoc;
  const view = doc.views[open.viewId];
  const block = useMemo(() => (open.kind === 'block' && view ? readBlocks(view).find((b) => b.id === open.blockId) : undefined), [open, view]);
  const gone = !view || (open.kind === 'block' ? !block || !hasBlockSettings(block) : viewSettingsParts(view.type).length === 0);

  // A view or block removed (here, by a collaborator or by undo) leaves nothing to show: back to what was there.
  useEffect(() => {
    if (gone) closeSettings();
  }, [gone, closeSettings]);

  // Settings are a form: the panel is wide while it shows them, and Esc returns.
  useSubPanel(closeSettings);

  if (gone || !view) return null;
  return (
    <div data-testid="settings-panel" className="flex flex-col accent-[var(--coral)]">
      <SubPanelHeader backLabel={backToRecord ? 'Back to the record' : 'Back to the base'} backTestId="settings-back" onBack={closeSettings} crumb={baseName} title={block ? blockName(block) : view.name} titleTestId="settings-panel-title" />
      <div className="flex min-w-0 flex-col px-[18px] pb-[18px] pt-4">
        {block ? <BlockSettings doc={doc} viewId={view.id} block={block} update={update} /> : <ViewSettings baseId={baseId} doc={doc} view={view} section={open.kind === 'view' ? open.section : undefined} request={open} update={update} />}
      </div>
    </div>
  );
}
